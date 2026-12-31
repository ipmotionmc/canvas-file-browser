import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Entry } from '@core/types'
import type { ProjectItem } from '@core/projects'
import type { AgentEvent, AgentSession, AgentSnapshot } from '@core/agent'
import { phoneConversations } from './conversations'
import { deviceName, guestChannels, phoneChannels, phoneEvents, privateAddress, type SharedPlugin } from '@core/phone'
import { bytes, guard, httpHost, json, refuse, send, type Serve, type Tab } from '../httpHost'
import type { Forward } from '../plugins/gateway'
import { rememberDays, type PhoneDevices } from './devices'
import type { PhoneGuests } from './guests'
import { pairPage } from './pairPage'

export interface PhoneServerOptions {
  devices: PhoneDevices
  guests: PhoneGuests
  /** Whether the user's own phones may come in. A plugin can be shared without that. */
  phones(): boolean
  /** Name and version of plugins, for the page of a colleague. */
  shared(keys: string[]): SharedPlugin[]
  platform: string
  serve: Serve
  pluginOpen(token: string): boolean
  forward?: Forward
  /** The application's own page and its assets. Null when there is no such file. */
  page(path: string): Promise<{ type: string; data: Uint8Array } | null>
  /** Scripts written into the page itself, which only the development server needs. */
  inlineScripts?: boolean
  /** Projects a phone may open: ones that already have conversations or are open. Never any folder by its path. */
  knows(path: string): boolean
  root(): string | null
  /** Whether this path, as people write it, is inside the open project. */
  inside(path: string): Promise<boolean>
  /** One conversation as it is now. */
  conversation(id: string): AgentEvent | undefined
  /** Streams a file from the phone into the project and returns where it went. */
  receive(dir: string, name: string, data: IncomingMessage): Promise<string>
  /** Asks the computer to put away what is being written there. Throws when it needs somebody at the computer first. */
  settle(): Promise<void>
  /** The project was changed from a phone, so the computer follows. */
  opened(entry: Entry): void
  /** A phone asked to come in, came or went. */
  changed(): void
}
/** A phone that sleeps does not answer, and must not keep anybody else waiting for long. */
const settleMs = 1000
const idleMs = 60_000, cookieAge = rememberDays * 86_400
/** Asked for by the shared interface, though it means nothing on a phone. Answered instead of refused. */
const quiet: Record<string, unknown> = { 'history:active': false, 'usage:accounts': [] }

/** The same handlers as the client, for phones on the same network that somebody at the computer let in.
 * Everything but the pairing page needs a pass, and a pass opens only what phoneChannels names. */
export function phoneServer(o: PhoneServerOptions) {
  const pluginBase = /^cfb:\/\/plugin-([a-f0-9]+(?:\/[a-f0-9]+)?)\/$/
  /** What answers with the page of a plugin. */
  const pages = new Set(['plugins:open', 'plugins:openApp', 'plugins:openProject', 'plugins:picture', 'plugins:dialog'])
  /** Plugin pages come from here as well, under their one-time address. */
  const here = (value: unknown) => {
    const page = value as { base?: string; origin?: boolean } | null, token = page?.base && pluginBase.exec(page.base)?.[1]
    if (page?.origin) throw Error('请在电脑上使用这个插件')
    return token ? { ...page, base: '/plugin/' + token + '/' } : value
  }
  const guestOf = (tab: Tab) => tab.owner.startsWith('guest:') ? tab.owner.slice(6) : undefined
  /** Tabs of the user's own phones. A colleague hears of nothing but their plugins. */
  const own = () => [...host.tabs.values()].filter(tab => !guestOf(tab))
  /** What a colleague was let in to is looked up each time, so it ends at once when it is taken back. */
  const guestCall = async (guest: { id: string; name: string; plugins: string[] }, channel: string, args: unknown[], caller: Tab, run: () => unknown) => {
    if (!guestChannels.has(channel)) throw Error('没有权限')
    if (channel === 'plugins:shared') return o.shared(guest.plugins)
    if ((channel === 'plugins:openApp' || channel === 'plugins:look') && !guest.plugins.includes(String(args[0]))) throw Error('这个插件没有分享给你，或者分享已停止')
    // Where the data lies is chosen at the computer.
    if (channel === 'plugins:use') args.length = Math.min(args.length, 2)
    caller.guest = { id: guest.id, name: guest.name }
    return pages.has(channel) ? here(await run()) : run()
  }
  const host = httpHost({ serve: o.serve, pluginOpen: o.pluginOpen, forward: o.forward, device: 'phone', compress: true, call: async (channel, args, caller, run) => {
    const guest = guestOf(caller)
    if (guest) { const now = o.guests.known(guest); if (!now) throw Error('分享已停止'); return guestCall(now, channel, args, caller, run) }
    if (channel in quiet) return quiet[channel]
    if (channel === 'phone:conversation' || channel === 'project:settled') return run()
    if (!phoneChannels.has(channel)) throw Error('请在电脑上操作')
    if (channel === 'fs:setRoot') {
      if (typeof args[0] !== 'string' || !o.knows(args[0])) throw Error('请在电脑上打开这个项目')
      if (args[0] !== o.root()) { await o.settle(); await settle(caller) }
      const entry = await run() as Entry | null
      if (entry) { o.opened(entry); for (const tab of own()) if (tab !== caller) tab.send('project:changed', entry) }
      return entry
    }
    // Paths can be written by hand. Outside the project they lead nowhere, not even to names.
    const written = channel === 'fs:resolve' ? String(args[0]) : channel === 'fs:complete' ? /^.*\//s.exec(String(args[0]))?.[0] : undefined
    if (written && !await o.inside(written) && !o.knows(written)) return channel === 'fs:complete' ? { base: written, items: [] } : { path: written, exists: false, inRoot: false, hidden: false }
    // Whoever asks here is a phone, whatever it says.
    if (channel === 'plugins:openApp') args[1] = true
    if (channel === 'plugins:openProject') args[0] = true
    if (channel === 'plugins:use') args.length = Math.min(args.length, 2)
    const value = await run()
    // Only the ones it may open, not everything the user has.
    if (channel === 'projects:list') return (value as ProjectItem[]).filter((item) => o.knows(item.path))
    if (channel === 'agent:snapshot') return { ...value as AgentSnapshot, sessions: (value as AgentSnapshot).sessions.map(talks.head) }
    if (channel === 'agent:send') return talks.head(value as AgentSession)
    if (!pages.has(channel)) return value
    return here(value)
  } })
  const talks = phoneConversations(() => own().values(), id => o.conversation(id))
  // Answered above, for a colleague only.
  host.registry.handle('plugins:shared', () => [])
  host.registry.handle('phone:conversation', (caller, id: string) => talks.open(caller as Tab, String(id)))
  let asked = 0
  const answers = new Map<string, () => void>()
  host.registry.handle('project:settled', (caller, id: number) => { answers.get(caller.id + ':' + id)?.() })
  /** Lets the phones keep what is being written there while its project is still open. */
  const settle = async (except?: Tab) => {
    const id = ++asked
    await Promise.all(own().filter(tab => tab !== except && tab.connected).map(tab => new Promise<void>(done => {
      const key = tab.id + ':' + id, end = () => { clearTimeout(timer); answers.delete(key); done() }, timer = setTimeout(end, settleMs)
      answers.set(key, end)
      tab.send('project:settle', id)
    })))
  }
  /** Where the request came in, when it came from this network. */
  const near = ({ socket: { localAddress = '', localPort, remoteAddress = '' } }: IncomingMessage) => {
    const local = localAddress.replace(/^::ffff:/, '')
    return privateAddress(remoteAddress) && privateAddress(local) ? { local, remoteAddress, name: local + ':' + localPort } : undefined
  }
  // The exact address defeats DNS rebinding; the origin defeats requests from other pages the phone has open.
  const trusted = ({ headers: { host, origin } }: IncomingMessage, name: string, plugin: boolean) => host === name && (!origin || origin === 'http://' + name || plugin && origin === 'null')
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    guard(res)
    try {
      const from = near(req)
      if (!from) return void req.socket.destroy()
      const { local, remoteAddress, name } = from, plugin = /^\/plugin\//.test(req.url ?? '')
      if (!trusted(req, name, plugin)) return json(res, { error: '请求来源无效' }, 403)
      const url = new URL(req.url ?? '/', 'http://' + name)
      // A long upload may take as long as it needs, as long as something arrives.
      if (req.method === 'POST') req.setTimeout(idleMs, () => req.destroy()).once('end', () => req.setTimeout(0))
      const pass = /(?:^|;\s*)bohu_phone=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1]
      const guestPass = /(?:^|;\s*)bohu_guest=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1]
      const keep = (token: string, name = 'bohu_phone') => res.setHeader('Set-Cookie', `${name}=${token}; Path=/; Max-Age=${cookieAge}; HttpOnly; SameSite=Strict`)
      if (plugin) return await host.plugin(req, res, url, "'self'")
      if (url.pathname.startsWith('/api/join') && req.method === 'POST') {
        if (url.pathname === '/api/join') {
          if (req.headers['content-type'] !== 'application/json') return json(res, null, 400)
          const { code, name } = JSON.parse((await bytes(req, 1024)).toString()) ?? {}
          const request = o.guests.ask(code, name, remoteAddress.replace(/^::ffff:/, ''), o.guests.find(guestPass)?.id)
          if (!request) return json(res, null, 403)
          o.changed()
          return json(res, { id: request.id, number: request.number })
        }
        const result = o.guests.collect(url.pathname.slice('/api/join/'.length))
        if (result.state === 'allowed') keep(result.token, 'bohu_guest')
        return json(res, { state: result.state })
      }
      if (url.pathname.startsWith('/api/pair') && req.method === 'POST' && o.phones()) {
        if (url.pathname === '/api/pair') {
          if (req.headers['content-type'] !== 'application/json') return json(res, null, 400)
          const { code } = JSON.parse((await bytes(req, 1024)).toString()) ?? {}
          const request = o.devices.ask(code, deviceName(String(req.headers['user-agent'] ?? '')), remoteAddress.replace(/^::ffff:/, ''), local, o.devices.find(pass))
          if (!request) return json(res, null, 403)
          o.changed()
          return json(res, { id: request.id, number: request.number })
        }
        const result = o.devices.collect(url.pathname.slice('/api/pair/'.length))
        if (result.state === 'allowed') keep(result.token)
        return json(res, { state: result.state })
      }
      const device = o.phones() ? o.devices.find(pass) : undefined, guest = device ? undefined : o.guests.find(guestPass)
      if (guest) {
        if (url.pathname.startsWith('/api/')) {
          if (url.pathname === '/api/session' && req.method === 'GET') return json(res, { platform: o.platform, guest: true })
          const events = url.pathname === '/api/events'
          if (!events && !url.pathname.startsWith('/api/call/')) return json(res, null, 404)
          if (events) res.once('close', () => setImmediate(o.changed))
          if (!await host.api(req, res, url, 'guest:' + guest.id)) return json(res, null, 404)
          if (events) o.changed()
          return
        }
        if (req.method !== 'GET') return json(res, null, 405)
        if (url.pathname === '/') keep(guestPass!, 'bohu_guest')
        return await page(res, req, url, '/guest.html')
      }
      if (!device) {
        if (req.method !== 'GET' || url.pathname !== '/') return json(res, { error: '这台手机还没有连接，请重新扫码' }, 401)
        const nonce = randomBytes(16).toString('base64')
        res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`)
        return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pairPage(nonce, !!guestPass))
      }
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/session' && req.method === 'GET') return json(res, { platform: o.platform, phone: true })
        if (url.pathname === '/api/upload' && req.method === 'POST') return json(res, { path: await o.receive(url.searchParams.get('dir') ?? '', url.searchParams.get('name') ?? '', req) })
        const events = url.pathname === '/api/events'
        if (events) res.once('close', () => setImmediate(o.changed))
        if (!await host.api(req, res, url, device)) return json(res, null, 404)
        if (events) o.changed()
        return
      }
      if (req.method !== 'GET') return json(res, null, 405)
      // Every visit counts from today again, here and in the browser.
      if (url.pathname === '/') keep(pass!)
      await page(res, req, url, '/web.html')
    } catch (error) {
      if (res.headersSent) return void res.destroy()
      json(res, { error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }
  /** The application's own files. They are the same for everybody and say nothing about the user. */
  const page = async (res: ServerResponse, req: IncomingMessage, url: URL, start: string) => {
    const name = req.headers.host!
    const file = await o.page(url.pathname === '/' ? start : url.pathname + url.search)
    if (!file) return json(res, null, 404)
    const scripts = o.inlineScripts ? " 'unsafe-inline' 'unsafe-eval'" : ''
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'${scripts}; connect-src 'self'${o.inlineScripts ? ' ws:' : ''}; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`)
    // Built files carry their content in their name, so a phone loads the application once.
    if (!o.inlineScripts && url.pathname.startsWith('/assets/')) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    await send(req, res, file.type, file.data)
  }
  const server = createServer({ requestTimeout: 0, headersTimeout: 30_000 }, answer).on('upgrade', (req, socket, head) => {
    const from = near(req)
    if (!from) socket.destroy(); else if (trusted(req, from.name, true)) host.upgrade(req, socket, head); else refuse(socket, '403 Forbidden')
  })
  return {
    server, registry: host.registry, settle: () => settle(),
    broadcast: (channel: string, ...args: unknown[]) => {
      if (channel === 'agent:event') talks.event(args[0] as AgentEvent)
      else if (phoneEvents.has(channel)) for (const tab of own()) tab.send(channel, ...args)
      // A colleague's page is loaded again when its plugin changed. Which others there are is none of their business.
      if (channel === 'plugins:changed') for (const tab of host.tabs.values()) {
        const guest = guestOf(tab), keys = guest && Array.isArray(args[0]) ? args[0].filter(key => o.guests.known(guest)?.plugins.includes(key)) : []
        if (keys.length) tab.send(channel, keys)
      }
    },
    online: (device: string) => [...host.tabs.values()].some(tab => tab.owner === device && tab.connected),
    /** Ends what a phone has open right now, and with it everything that belonged to its pages. */
    drop(device: string) { for (const tab of [...host.tabs.values()]) if (tab.owner === device) { tab.send(guestOf(tab) ? 'guest:over' : 'host:reload'); tab.close() } },
    /** The usual port, so that a saved address keeps working, or any other when that one is taken. */
    async listen(preferred: number, address = '0.0.0.0') {
      for (const port of [preferred, 0]) {
        const error = await new Promise<NodeJS.ErrnoException | null>(done => {
          const failed = (e: Error) => done(e)
          server.once('error', failed).listen(port, address, () => { server.off('error', failed); done(null) })
        })
        if (!error) return (server.address() as AddressInfo).port
        if (error.code !== 'EADDRINUSE' || !port) throw error
      }
      throw Error('unreachable')
    },
    close: () => new Promise<void>(done => { talks.close(); host.close(); server.close(() => done()); server.closeAllConnections() }),
  }
}
