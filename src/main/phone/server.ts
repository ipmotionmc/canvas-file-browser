import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { Entry } from '@core/types'
import type { AgentEvent, AgentSession, AgentSnapshot } from '@core/agent'
import { phoneConversations } from './conversations'
import { deviceName, phoneChannels, phoneEvents, privateAddress } from '@core/phone'
import { bytes, guard, httpHost, json, send, type Serve, type Tab } from '../httpHost'
import type { PhoneDevices } from './devices'
import { pairPage } from './pairPage'

export interface PhoneServerOptions {
  devices: PhoneDevices
  platform: string
  serve: Serve
  /** The application's own page and its assets. Null when there is no such file. */
  page(path: string): Promise<{ type: string; data: Uint8Array } | null>
  /** Scripts written into the page itself, which only the development server needs. */
  inlineScripts?: boolean
  /** Projects a phone may open: ones that already have conversations or are open. Never any folder by its path. */
  knows(path: string): boolean
  /** One conversation as it is now. */
  conversation(id: string): AgentSession | undefined
  /** Streams a file from the phone into the project and returns where it went. */
  receive(dir: string, name: string, data: IncomingMessage): Promise<string>
  /** The project was changed from a phone, so the computer follows. */
  opened(entry: Entry): void
  /** A phone asked to come in, came or went. */
  changed(): void
}
/** Asked for by the shared interface, though it means nothing on a phone. Answered instead of refused. */
const quiet: Record<string, unknown> = { 'history:active': false, 'usage:accounts': [] }

/** The same handlers as the client, for phones on the same network that somebody at the computer let in.
 * Everything but the pairing page needs a pass, and a pass opens only what phoneChannels names. */
export function phoneServer(o: PhoneServerOptions) {
  const pluginBase = /^cfb:\/\/plugin-([a-f0-9]+)\/$/
  const host = httpHost({ serve: o.serve, compress: true, call: async (channel, args, caller, run) => {
    if (channel in quiet) return quiet[channel]
    if (channel === 'phone:conversation') return run()
    if (!phoneChannels.has(channel)) throw Error('请在电脑上操作')
    if (channel === 'fs:setRoot') {
      if (typeof args[0] !== 'string' || !o.knows(args[0])) throw Error('请在电脑上打开这个项目')
      const entry = await run() as Entry | null
      if (entry) { o.opened(entry); for (const tab of host.tabs.values()) if (tab !== caller) tab.send('project:changed', entry) }
      return entry
    }
    const value = await run()
    if (channel === 'agent:snapshot') return { ...value as AgentSnapshot, sessions: (value as AgentSnapshot).sessions.map(talks.head) }
    if (channel === 'agent:send') return talks.head(value as AgentSession)
    if (channel !== 'plugins:open' && channel !== 'plugins:picture') return value
    // Plugin pages come from here as well, under their one-time address.
    const page = value as { base?: string; origin?: boolean } | null
    const token = page?.base && pluginBase.exec(page.base)?.[1]
    if (page?.origin) throw Error('请在电脑上使用这个插件')
    return token ? { ...page, base: '/plugin/' + token + '/' } : value
  } })
  const talks = phoneConversations(() => host.tabs.values(), id => o.conversation(id))
  host.registry.handle('phone:conversation', (caller, id: string) => talks.open(caller as Tab, String(id)))
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    guard(res)
    try {
      const { localAddress = '', localPort, remoteAddress = '' } = req.socket, local = localAddress.replace(/^::ffff:/, '')
      if (!privateAddress(remoteAddress) || !privateAddress(local)) return void req.socket.destroy()
      // The exact address defeats DNS rebinding; the origin defeats requests from other pages the phone has open.
      const name = local + ':' + localPort, plugin = /^\/plugin\//.test(req.url ?? '')
      if (req.headers.host !== name || (req.headers.origin && req.headers.origin !== 'http://' + name && !(plugin && req.headers.origin === 'null'))) return json(res, { error: '请求来源无效' }, 403)
      const url = new URL(req.url ?? '/', 'http://' + name)
      if (plugin) return await host.plugin(req, res, url, "'self'")
      if (url.pathname.startsWith('/api/pair') && req.method === 'POST') {
        if (url.pathname === '/api/pair') {
          if (req.headers['content-type'] !== 'application/json') return json(res, null, 400)
          const { code } = JSON.parse((await bytes(req, 1024)).toString()) ?? {}
          const request = o.devices.ask(code, deviceName(String(req.headers['user-agent'] ?? '')), remoteAddress.replace(/^::ffff:/, ''))
          if (!request) return json(res, null, 403)
          o.changed()
          return json(res, { id: request.id, number: request.number })
        }
        const result = o.devices.collect(url.pathname.slice('/api/pair/'.length))
        if (result.state === 'allowed') res.setHeader('Set-Cookie', `bohu_phone=${result.token}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Strict`)
        return json(res, { state: result.state })
      }
      const device = o.devices.find(/(?:^|;\s*)bohu_phone=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1])
      if (!device) {
        if (req.method !== 'GET' || url.pathname !== '/') return json(res, { error: '这台手机还没有连接，请重新扫码' }, 401)
        const nonce = randomBytes(16).toString('base64')
        res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`)
        return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(pairPage(nonce))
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
      const file = await o.page(url.pathname === '/' ? '/web.html' : url.pathname + url.search)
      if (!file) return json(res, null, 404)
      const scripts = o.inlineScripts ? " 'unsafe-inline' 'unsafe-eval'" : ''
      res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'${scripts}; connect-src 'self'${o.inlineScripts ? ' ws:' : ''}; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`)
      // Built files carry their content in their name, so a phone loads the application once.
      if (!o.inlineScripts && url.pathname.startsWith('/assets/')) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
      await send(req, res, file.type, file.data)
    } catch (error) {
      if (res.headersSent) return void res.destroy()
      json(res, { error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }
  const server = createServer(answer)
  return {
    registry: host.registry,
    broadcast: (channel: string, ...args: unknown[]) => {
      if (channel === 'agent:event') talks.event(args[0] as AgentEvent)
      else if (phoneEvents.has(channel)) host.broadcast(channel, ...args)
    },
    online: (device: string) => [...host.tabs.values()].some(tab => tab.owner === device && tab.connected),
    /** Ends what a phone has open right now, and with it everything that belonged to its pages. */
    drop(device: string) { for (const tab of [...host.tabs.values()]) if (tab.owner === device) { tab.send('host:reload'); tab.close() } },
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
