import { createServer, request, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { guard, json, refuse, serverPath } from '../httpHost'
import type { ServerAddress } from './server'

/** Where the requests of one opened page go: `token` names the page, and `token/use/id` another plugin it uses. */
export interface Route {
  where(): Promise<ServerAddress>
  /** What the program is told about the page. The page cannot say any of it itself. */
  headers: Record<string, string>
  /** Origin of a page that has one. The others say "null". */
  origin?: string
  /** Where the page itself is open, when the way it came does not tell. */
  device?: Device
  /** Everything it has open ends with this. */
  signal: AbortSignal
}
export type Device = 'computer' | 'phone'
export interface Forward {
  request(req: IncomingMessage, res: ServerResponse, token: string, path: string, device: Device): Promise<void>
  /** Only once the server around it has looked at who is asking. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, token: string, path: string, device: Device): Promise<void>
}

/** About one connection, not about what is sent over it. */
const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']
/** Who the user is here is not the program's business. An address of a page is a secret, and Referer could hold it. */
const KEPT_BACK = new Set([...HOP, 'host', 'expect', 'cookie', 'authorization', 'origin', 'referer'])
/** These would change what the browser keeps for this address, which on a phone is the one of the application. */
const NOT_BACK = new Set([...HOP, 'set-cookie', 'set-cookie2', 'clear-site-data', 'content-security-policy-report-only', 'strict-transport-security', 'x-frame-options'])

function outgoing(from: IncomingHttpHeaders, route: Route, token: string, device: Device) {
  const headers: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(from)) if (value !== undefined && !KEPT_BACK.has(name) && !name.startsWith('x-bohu-')) headers[name] = value
  return { ...headers, ...route.headers, 'X-Bohu-Token': token, 'X-Bohu-Device': route.device ?? device }
}
const allowed = (origin: string | undefined, route: Route) => origin === undefined || origin === 'null' || origin === route.origin

/**
 * Hands requests of a page to the program of its plugin and streams both ways. The one-time address says which page it
 * is, and so which project. The page never learns the program's own address or its secret.
 */
export function forwarder(route: (token: string) => Route | undefined): Forward {
  /** Runs `end` when the page is closed. The page may have hundreds of requests, so nothing is left behind. */
  const until = (signal: AbortSignal, over: Duplex | ServerResponse, end: () => void) => {
    signal.addEventListener('abort', end)
    over.once('close', () => signal.removeEventListener('abort', end))
  }
  return {
    async request(req, res, token, path, device) {
      const to = route(token)
      if (to && !allowed(req.headers.origin, to)) return json(res, { error: '请求来源无效' }, 403)
      const cors = (names?: string[]) => {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? 'null')
        res.setHeader('Vary', 'Origin')
        if (names) res.setHeader('Access-Control-Expose-Headers', names.join(', '))
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        // Opened as a page of its own it would have the origin of this address.
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      }
      cors()
      if (!to) return json(res, { error: '插件页面已失效，请重新打开' }, 404)
      if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
        res.setHeader('Access-Control-Allow-Methods', req.headers['access-control-request-method'])
        if (req.headers['access-control-request-headers']) res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'])
        if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true')
        res.setHeader('Access-Control-Max-Age', '600')
        return void res.writeHead(204).end()
      }
      until(to.signal, res, () => { req.destroy(); res.destroy() })
      let at: ServerAddress
      try { at = await to.where() } catch (error) { return res.destroyed ? undefined : json(res, { error: (error as Error).message }, 503) }
      if (to.signal.aborted || res.destroyed) return void res.destroy()
      const headers: Record<string, string | string[]> = outgoing(req.headers, to, at.token, device)
      // A body of unknown length keeps saying so, whatever the method.
      if (req.headers['transfer-encoding']) headers['transfer-encoding'] = 'chunked'
      // A new connection each time: one that is kept could be closed by the program just as it is used again.
      const out = request({ host: '127.0.0.1', port: at.port, method: req.method, path, headers, agent: false })
      res.once('close', () => out.destroy())
      // It may have answered before it read everything. Then the answer is what counts.
      out.on('error', () => { if (!res.headersSent && !res.destroyed) json(res, { error: '本机程序没有响应' }, 502) })
      out.on('response', (answer) => {
        for (const [name, value] of Object.entries(answer.headers)) if (value !== undefined && !NOT_BACK.has(name) && !name.startsWith('access-control-')) res.setHeader(name, value)
        const moved = answer.headers.location
        // The program does not know the first part of its address here.
        if (moved && /^\/(?!\/)/.test(moved)) res.setHeader('Location', req.url!.slice(0, req.url!.length - path.length) + moved)
        cors(Object.keys(answer.headers))
        res.writeHead(answer.statusCode!, answer.statusMessage)
        res.flushHeaders()
        answer.on('error', () => res.destroy())
        answer.pipe(res)
      })
      req.on('error', () => out.destroy())
      req.pipe(out)
    },
    async upgrade(req, socket, head, token, path, device) {
      socket.on('error', () => socket.destroy())
      const to = route(token)
      if (!to || req.headers.upgrade?.toLowerCase() !== 'websocket') return refuse(socket, to ? '400 Bad Request' : '404 Not Found')
      if (!allowed(req.headers.origin, to)) return refuse(socket, '403 Forbidden')
      until(to.signal, socket, () => socket.destroy())
      const at = await to.where().catch(() => undefined)
      if (!at) return refuse(socket, '503 Service Unavailable')
      if (to.signal.aborted || socket.destroyed) return void socket.destroy()
      const out = request({ host: '127.0.0.1', port: at.port, path, headers: { ...outgoing(req.headers, to, at.token, device), Connection: 'Upgrade', Upgrade: 'websocket' }, agent: false })
      socket.once('close', () => out.destroy())
      out.on('error', () => refuse(socket, '502 Bad Gateway'))
      out.on('response', (answer) => { answer.destroy(); refuse(socket, answer.statusCode + ' ' + (answer.statusMessage ?? '')) })
      out.on('upgrade', (answer, inner, first) => {
        const lines: string[] = []
        for (let i = 0; i < answer.rawHeaders.length; i += 2) if (!/^set-cookie/i.test(answer.rawHeaders[i])) lines.push(answer.rawHeaders[i] + ': ' + answer.rawHeaders[i + 1])
        inner.on('error', () => socket.destroy()).once('close', () => socket.destroy())
        socket.once('close', () => inner.destroy())
        inner.setTimeout(0)
        inner.setNoDelay(true)
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + lines.join('\r\n') + '\r\n\r\n')
        if (first.length) socket.write(first)
        if (head.length) inner.write(head)
        inner.pipe(socket)
        socket.pipe(inner)
      })
      out.end()
    },
  }
}

/** The address pages of the client use, since a scheme of its own can neither stream uploads nor open a WebSocket. */
export function gateway(forward: Forward) {
  let port = 0, starting: Promise<void> | undefined
  // The exact host defeats DNS rebinding.
  const find = (req: IncomingMessage) => req.headers.host === '127.0.0.1:' + port ? serverPath(req.url, '/') : null
  const server = createServer({ requestTimeout: 0 }, (req, res) => {
    guard(res)
    const to = find(req)
    if (!to) return json(res, null, 404)
    void forward.request(req, res, to.token, to.path, 'computer').catch(() => res.destroy())
  }).on('upgrade', (req, socket, head) => {
    const to = find(req)
    if (to) void forward.upgrade(req, socket, head, to.token, to.path, 'computer').catch(() => socket.destroy()); else refuse(socket, '404 Not Found')
  })
  return {
    /** Only once a plugin needs it. */
    start: () => starting ??= new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', () => { port = (server.address() as AddressInfo).port; server.unref(); done() })).catch((error) => { starting = undefined; throw error }),
    address: (token: string) => `http://127.0.0.1:${port}/${token}/`,
    close() { server.close(); server.closeAllConnections() },
  }
}
