import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Caller, Registry } from '../main/host'

const MAX_BODY = 32 * 1024 * 1024
const IDLE = 60_000
const PAGE: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
}
const digest = (text: string) => createHash('sha256').update(text).digest()

/** One browser tab. Events wait here through a short disconnect, then the tab counts as closed. */
class Tab implements Caller {
  private stream?: ServerResponse
  private waiting: string[] = []
  private closed: (() => void)[] = []
  private timer?: NodeJS.Timeout
  constructor(readonly id: string, private remove: () => void) { this.expire() }
  private expire() { this.timer = setTimeout(() => this.close(), IDLE).unref() }
  close() {
    clearTimeout(this.timer)
    this.stream?.end()
    this.remove()
    for (const listener of this.closed.splice(0)) listener()
  }
  onClose(listener: () => void) { this.closed.push(listener) }
  send(channel: string, ...args: unknown[]) {
    const data = 'data: ' + JSON.stringify({ channel, args }) + '\n\n'
    if (this.stream) this.stream.write(data)
    else if (this.waiting.length < 5000) this.waiting.push(data)
  }
  attach(res: ServerResponse) {
    clearTimeout(this.timer)
    this.stream?.end()
    this.stream = res
    for (const data of this.waiting.splice(0)) res.write(data)
    res.once('close', () => { if (this.stream === res) { this.stream = undefined; this.expire() } })
  }
}

async function bytes(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > MAX_BODY) throw Error('请求内容过大')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
const body = async (req: IncomingMessage) => (await bytes(req)).toString()

export interface ServerOptions {
  publicDir: string
  platform: string
  serve(req: Request, kind: string, rest: string): Promise<Response>
}

/**
 * The same handlers as the client, over HTTP on this computer only. They can run an agent and change
 * files, so every API request needs the random key from the link printed at startup.
 */
export function localServer({ publicDir, platform, serve }: ServerOptions) {
  const key = randomBytes(24).toString('hex')
  const handlers = new Map<string, Parameters<Registry['handle']>[1]>()
  const tabs = new Map<string, Tab>()
  const registry: Registry = { handle: (channel, handler) => { handlers.set(channel, handler) } }
  const broadcast = (channel: string, ...args: unknown[]) => { for (const tab of tabs.values()) tab.send(channel, ...args) }
  const tab = (id: unknown) => {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return
    let found = tabs.get(id)
    const fresh = !found
    if (!found) tabs.set(id, found = new Tab(id, () => tabs.delete(id)))
    return { tab: found, fresh }
  }
  const allowed = (value: string | undefined) => !!value && timingSafeEqual(digest(value), digest(key))

  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    try {
      // The exact host defeats DNS rebinding; the origin defeats requests from other local pages.
      const host = '127.0.0.1:' + req.socket.localPort, own = req.socket.localPort === portOf(pages)
      // A plugin page is sandboxed and says "null". Its one-time address is what lets it read its own files.
      const plugin = /^\/plugin\//.test(req.url ?? '')
      if (own && !plugin) return json(null, 404)
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host && !(plugin && req.headers.origin === 'null'))) return json({ error: '请求来源无效' }, 403)
      const url = new URL(req.url ?? '/', 'http://' + host)
      if (plugin) {
        if (!['GET', 'HEAD', 'POST'].includes(req.method!)) return json(null, 405)
        const range = req.headers.range, closed = new AbortController()
        res.once('close', () => closed.abort())
        const response = await serve(new Request(url, { method: req.method, signal: closed.signal, headers: range ? { range } : {}, ...(req.method === 'POST' && { body: await bytes(req) }) }), 'plugin', url.pathname.slice('/plugin/'.length))
        res.removeHeader('X-Frame-Options')
        for (const [name, value] of response.headers) res.setHeader(name, value)
        // A web page of the project is shown inside a plugin page, which has no origin that could be named here.
        const inner = /^\/plugin\/[^/]+\/(site|web)\//.test(url.pathname)
        res.setHeader('Content-Security-Policy', (response.headers.get('Content-Security-Policy') ?? "default-src 'none'") + (inner ? '' : "; frame-ancestors 'self' http://127.0.0.1:" + portOf(server)))
        res.writeHead(response.status)
        if (!response.body) return res.end()
        await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res).catch(() => {})
        return
      }
      const cookie = 'bohu' + req.socket.localPort
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET') return json(null, 405)
        if (url.pathname === '/' && url.searchParams.has('key')) {
          if (allowed(url.searchParams.get('key')!)) res.setHeader('Set-Cookie', `${cookie}=${key}; Path=/api; HttpOnly; SameSite=Strict`)
          return res.writeHead(303, { Location: '/' }).end()
        }
        const asset = url.pathname === '/' ? '/web.html' : url.pathname
        if (asset !== '/web.html' && !/^\/assets\/[\w.-]+$/.test(asset)) return json(null, 404)
        const data = await readFile(join(publicDir, asset)).catch(() => null)
        if (!data) return json(null, 404)
        res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'self' http://127.0.0.1:" + portOf(pages) + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        res.writeHead(200, { 'Content-Type': PAGE[extname(asset)] ?? 'application/octet-stream' })
        return res.end(data)
      }
      if (!allowed(req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + cookie + '=([a-f0-9]+)'))?.[1])) return json({ error: '链接已失效，请使用终端里最新的链接打开' }, 401)
      const [action, ...rest] = url.pathname.slice('/api/'.length).split('/')
      if (action === 'session' && req.method === 'GET') return json({ platform })
      if (action === 'events' && req.method === 'GET') {
        const entry = tab(url.searchParams.get('client'))
        if (!entry) return json(null, 400)
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + JSON.stringify({ channel: 'host:hello', args: [entry.fresh] }) + '\n\n')
        const ping = setInterval(() => res.write(': ping\n\n'), 15_000).unref()
        res.once('close', () => clearInterval(ping))
        entry.tab.attach(res)
        return
      }
      if (action === 'asset' && (req.method === 'GET' || req.method === 'HEAD')) {
        const closed = new AbortController()
        res.once('close', () => closed.abort())
        const range = req.headers.range
        const response = await serve(new Request(url, { method: req.method, signal: closed.signal, headers: range ? { range } : {} }), rest[0] ?? '', rest.slice(1).join('/'))
        response.headers.delete('Access-Control-Allow-Origin')
        for (const [name, value] of response.headers) res.setHeader(name, value)
        // A project's HTML or SVG must not become a page that can use this key.
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        res.writeHead(response.status)
        if (!response.body) return res.end()
        await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res).catch(() => {})
        return
      }
      if (action === 'call' && req.method === 'POST' && req.headers['content-type'] === 'application/json') {
        const channel = decodeURIComponent(rest.join('/')), handler = handlers.get(channel), caller = tab(req.headers['x-client'])
        if (!caller) return json(null, 400)
        if (!handler) return json({ error: '此功能需要在客户端中使用' }, 404)
        const args = JSON.parse(await body(req))
        if (!Array.isArray(args) || args.length > 8) return json(null, 400)
        const value = await handler(caller.tab, ...args)
        if (channel === 'fs:setRoot' && value) for (const other of tabs.values()) if (other !== caller.tab) other.send('host:reload')
        if (value === undefined) return res.writeHead(204).end()
        if (value instanceof Uint8Array) return res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(value)
        return json(value)
      }
      json(null, 404)
    } catch (error) {
      if (res.headersSent) return void res.destroy()
      json({ error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }
  const server = createServer(answer)
  // Another port is another origin: a page served there can have storage and codecs, but nothing of this application.
  const pages = createServer(answer), portOf = (from: typeof server) => (from.address() as AddressInfo | null)?.port ?? 0
  const listen = async (port: number) => {
    for (const [one, at] of [[server, port], [pages, 0]] as const) await new Promise<void>((ok, fail) => one.once('error', fail).listen(at, '127.0.0.1', ok))
  }
  return { server, registry, broadcast, key, listen, pageOrigin: () => 'http://127.0.0.1:' + portOf(pages),
    close: () => { for (const tab of [...tabs.values()]) tab.close(); for (const one of [server, pages]) { one.close(); one.closeAllConnections() } } }
}
