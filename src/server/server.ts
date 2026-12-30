import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { extname, join } from 'node:path'
import { guard, httpHost, json, PAGE, refuse, type Serve } from '../main/httpHost'
import type { Forward } from '../main/plugins/gateway'

const digest = (text: string) => createHash('sha256').update(text).digest()

export interface ServerOptions { publicDir: string; platform: string; serve: Serve; pluginOpen(token: string): boolean; forward?: Forward }

/**
 * The same handlers as the client, over HTTP on this computer only. They can run an agent and change
 * files, so every API request needs the random key from the link printed at startup.
 */
export function localServer({ publicDir, platform, serve, pluginOpen, forward }: ServerOptions) {
  const key = randomBytes(24).toString('hex')
  const host = httpHost({ serve, pluginOpen, forward, call: async (channel, _args, caller, run) => {
    const value = await run()
    if (channel === 'fs:setRoot' && value) for (const other of host.tabs.values()) if (other !== caller) other.send('host:reload')
    return value
  } })
  const allowed = (value: string | undefined) => !!value && timingSafeEqual(digest(value), digest(key))

  // The exact host defeats DNS rebinding; the origin defeats requests from other local pages.
  const trusted = ({ headers: { host, origin } }: IncomingMessage, name: string, plugin: boolean) => host === name && (!origin || origin === 'http://' + name || plugin && origin === 'null')
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    guard(res)
    try {
      const name = '127.0.0.1:' + req.socket.localPort, own = req.socket.localPort === portOf(pages)
      // A plugin page is sandboxed and says "null".
      const plugin = /^\/plugin\//.test(req.url ?? '')
      if (own && !plugin) return json(res, null, 404)
      if (!trusted(req, name, plugin)) return json(res, { error: '请求来源无效' }, 403)
      const url = new URL(req.url ?? '/', 'http://' + name)
      if (plugin) return await host.plugin(req, res, url, "'self' http://127.0.0.1:" + portOf(server))
      const cookie = 'bohu' + req.socket.localPort
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET') return json(res, null, 405)
        if (url.pathname === '/' && url.searchParams.has('key')) {
          if (allowed(url.searchParams.get('key')!)) res.setHeader('Set-Cookie', `${cookie}=${key}; Path=/api; HttpOnly; SameSite=Strict`)
          return void res.writeHead(303, { Location: '/' }).end()
        }
        const asset = url.pathname === '/' ? '/web.html' : url.pathname
        if (asset !== '/web.html' && !/^\/assets\/[\w.-]+$/.test(asset)) return json(res, null, 404)
        const data = await readFile(join(publicDir, asset)).catch(() => null)
        if (!data) return json(res, null, 404)
        res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'self' http://127.0.0.1:" + portOf(pages) + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        res.writeHead(200, { 'Content-Type': PAGE[extname(asset)] ?? 'application/octet-stream' })
        return void res.end(data)
      }
      if (!allowed(req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + cookie + '=([a-f0-9]+)'))?.[1])) return json(res, { error: '链接已失效，请使用终端里最新的链接打开' }, 401)
      if (url.pathname === '/api/session' && req.method === 'GET') return json(res, { platform })
      if (!await host.api(req, res, url, 'browser')) json(res, null, 404)
    } catch (error) {
      if (res.headersSent) return void res.destroy()
      json(res, { error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }
  const serverFor = () => createServer({ requestTimeout: 0 }, answer).on('upgrade', (req, socket, head) => {
    if (trusted(req, '127.0.0.1:' + req.socket.localPort, true)) host.upgrade(req, socket, head); else refuse(socket, '403 Forbidden')
  })
  const server = serverFor()
  // Another port is another origin: a page served there can have storage and codecs, but nothing of this application.
  const pages = serverFor(), portOf = (from: typeof server) => (from.address() as AddressInfo | null)?.port ?? 0
  const listen = async (port: number) => {
    for (const [one, at] of [[server, port], [pages, 0]] as const) await new Promise<void>((ok, fail) => one.once('error', fail).listen(at, '127.0.0.1', ok))
  }
  return { server, registry: host.registry, broadcast: host.broadcast, key, listen, pageOrigin: () => 'http://127.0.0.1:' + portOf(pages),
    close: () => { host.close(); for (const one of [server, pages]) { one.close(); one.closeAllConnections() } } }
}
