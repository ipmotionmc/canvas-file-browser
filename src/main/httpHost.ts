import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Duplex } from 'node:stream'
import type { Caller, Registry } from './host'
import type { Device, Forward } from './plugins/gateway'

// What the browser edition and phone access have in common: the client's handlers over HTTP and one event stream.
// Who may call is decided by the server around it, before anything here runs.
const MAX_BODY = 32 * 1024 * 1024
const IDLE = 60_000
export const PAGE: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
}

/** One browser tab. Events wait here through a short disconnect, then the tab counts as closed. */
export class Tab implements Caller {
  private stream?: ServerResponse
  private waiting: string[] = []
  private closed: (() => void)[] = []
  private timer?: NodeJS.Timeout
  guest?: Caller['guest']
  constructor(readonly id: string, readonly owner: string, private remove: () => void) { this.expire() }
  private expire() { this.timer = setTimeout(() => this.close(), IDLE).unref() }
  get connected() { return !!this.stream }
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

export async function bytes(req: IncomingMessage, limit = MAX_BODY) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > limit) throw Error('请求内容过大')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}
const packed = promisify(gzip)
/** Text is sent compressed when that is worth it: over Wi-Fi a long conversation is most of the wait. */
export async function send(req: IncomingMessage, res: ServerResponse, type: string, data: Uint8Array | string) {
  const bytes = typeof data === 'string' ? Buffer.from(data) : data
  res.setHeader('Content-Type', type)
  if (bytes.length > 16_384 && /json|javascript|css|html|svg/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    const small = await packed(bytes, { level: 5 })
    res.writeHead(200, { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }).end(small)
  } else res.writeHead(200).end(bytes)
}
export function guard(res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
}
/** Turns away a request for a WebSocket. */
export const refuse = (socket: Duplex, status: string) => { socket.on('error', () => {}); socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`) }
/** Which page asks for its plugin's program, or for the one of another plugin, and for what. Nothing in the address is resolved, so it cannot lead to another page. */
export function serverPath(url: string | undefined, before: string) {
  const [, page, use, path] = /^([a-f0-9]{48})\/(?:server|use\/([a-z0-9][a-z0-9-]{1,39}))(\/.*)$/.exec(url?.startsWith(before) ? url.slice(before.length) : '') ?? []
  return page ? { page, token: use ? page + '/use/' + use : page, path } : null
}
async function reply(res: ServerResponse, response: Response) {
  res.writeHead(response.status)
  if (!response.body) return void res.end()
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res).catch(() => {})
}

type Handler = Parameters<Registry['handle']>[1]
export type Serve = (req: Request, kind: string, rest: string) => Promise<Response>
export interface ApiOptions {
  serve: Serve
  /** Whether this one-time address of a plugin page is in use. Asked before anything that was sent to it is read. */
  pluginOpen(token: string): boolean
  /** Hands requests of plugin pages to the program of their plugin. */
  forward?: Forward
  device?: Device
  /** For readers on another device. On the same computer it would only cost time. */
  compress?: boolean
  /** Runs a handler for a tab. Throws or returns a refusal for what this server does not offer. */
  call?(channel: string, args: unknown[], caller: Tab, run: () => unknown): unknown
}

export function httpHost({ serve, pluginOpen, forward, device = 'computer', compress = false, call = (_channel, _args, _caller, run) => run() }: ApiOptions) {
  const handlers = new Map<string, Handler>(), tabs = new Map<string, Tab>()
  /** A tab belongs to whoever opened it. Nobody else can listen on it by naming it. */
  const tab = (id: unknown, owner: string) => {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return
    let found = tabs.get(id)
    if (found && found.owner !== owner) return
    const fresh = !found
    if (!found) tabs.set(id, found = new Tab(id, owner, () => tabs.delete(id)))
    return { tab: found, fresh }
  }
  return {
    tabs,
    registry: { handle: (channel, handler) => { handlers.set(channel, handler) } } satisfies Registry,
    broadcast: (channel: string, ...args: unknown[]) => { for (const tab of tabs.values()) tab.send(channel, ...args) },
    close: () => { for (const tab of [...tabs.values()]) tab.close() },
    /** A plugin's page. Its one-time address is what lets it read its own files. */
    async plugin(req: IncomingMessage, res: ServerResponse, url: URL, ancestors: string) {
      const program = serverPath(req.url, '/plugin/')
      if (program && forward) return forward.request(req, res, program.token, program.path, device)
      if (!['GET', 'HEAD', 'POST'].includes(req.method!)) return json(res, null, 405)
      if (!pluginOpen(url.pathname.split('/')[2])) return json(res, null, 404)
      const range = req.headers.range, dest = req.headers['sec-fetch-dest'], closed = new AbortController()
      res.once('close', () => closed.abort())
      const response = await serve(new Request(url, { method: req.method, signal: closed.signal, headers: { ...(range && { range }), ...(typeof dest === 'string' && { 'sec-fetch-dest': dest }) }, ...(req.method === 'POST' && { body: await bytes(req) }) }), 'plugin', url.pathname.slice('/plugin/'.length))
      res.removeHeader('X-Frame-Options')
      for (const [name, value] of response.headers) res.setHeader(name, value)
      // A web page of the project, or a page of another plugin, is shown inside a plugin page, which has no origin that could be named here.
      const inner = /^\/plugin\/[^/]+\/(site|web|[a-f0-9]{48})\//.test(url.pathname)
      res.setHeader('Content-Security-Policy', (response.headers.get('Content-Security-Policy') ?? "default-src 'none'") + (inner ? '' : '; frame-ancestors ' + ancestors))
      await reply(res, response)
    },
    /** The only thing here that takes a WebSocket is the program of a plugin. */
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const program = serverPath(req.url, '/plugin/')
      if (program && forward) void forward.upgrade(req, socket, head, program.token, program.path, device).catch(() => socket.destroy()); else refuse(socket, '404 Not Found')
    },
    /** Everything under /api/ that needs no other knowledge than who is asking. False when it is not one of these. */
    async api(req: IncomingMessage, res: ServerResponse, url: URL, owner: string) {
      const [action, ...rest] = url.pathname.slice('/api/'.length).split('/')
      if (action === 'events' && req.method === 'GET') {
        const entry = tab(url.searchParams.get('client'), owner)
        if (!entry) return json(res, null, 400), true
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + JSON.stringify({ channel: 'host:hello', args: [entry.fresh] }) + '\n\n')
        const ping = setInterval(() => res.write(': ping\n\n'), 15_000).unref()
        res.once('close', () => clearInterval(ping))
        entry.tab.attach(res)
        return true
      }
      if (action === 'asset' && (req.method === 'GET' || req.method === 'HEAD')) {
        const closed = new AbortController(), range = req.headers.range
        res.once('close', () => closed.abort())
        const response = await serve(new Request(url, { method: req.method, signal: closed.signal, headers: range ? { range } : {} }), rest[0] ?? '', rest.slice(1).join('/'))
        response.headers.delete('Access-Control-Allow-Origin')
        for (const [name, value] of response.headers) res.setHeader(name, value)
        // A project's HTML or SVG must not become a page that can use this key.
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        await reply(res, response)
        return true
      }
      if (action === 'call' && req.method === 'POST' && req.headers['content-type'] === 'application/json') {
        const channel = decodeURIComponent(rest.join('/')), handler = handlers.get(channel), caller = tab(req.headers['x-client'], owner)
        if (!caller) return json(res, null, 400), true
        if (!handler) return json(res, { error: '此功能需要在客户端中使用' }, 404), true
        const args = JSON.parse((await bytes(req)).toString())
        if (!Array.isArray(args) || args.length > 8) return json(res, null, 400), true
        const value = await call(channel, args, caller.tab, () => handler(caller.tab, ...args))
        if (value === undefined) res.writeHead(204).end()
        else if (value instanceof Uint8Array) res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(value)
        else if (compress) await send(req, res, 'application/json; charset=utf-8', JSON.stringify(value))
        else json(res, value)
        return true
      }
      return false
    },
  }
}
