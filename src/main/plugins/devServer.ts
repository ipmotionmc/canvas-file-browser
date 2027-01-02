import { createHmac } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { PluginPage } from '@core/plugins'
import type { Caller } from '../host'
import { bytes, guard, json, refuse, serverPath } from '../httpHost'
import type { Forward } from './gateway'

/** The usual port, so an address keeps working after a restart, or any other when it is taken. */
const PORT = 8797
/** A page that is loaded again goes away for a moment. */
const GONE = 8000

export interface DevHost {
  open(caller: Caller, key: string): Promise<PluginPage>
  close(token: string): void
  call(caller: Caller, token: string, method: string, args: unknown[]): Promise<unknown>
  report(caller: Caller, token: string, text: string): void
  serve(req: Request, rest: string): Promise<Response>
  forward: Forward
  /** Pages inside an opened one are found behind `around`. What one of them asks for itself comes with its secret. */
  within(around: string, secret: string): false | { token?: string }
  /** What a page gets in its address, so that it looks right from the start. */
  look(theme: string | null): string
}
interface Open { caller: Caller; key: string; stream?: ServerResponse; waiting: string[]; timer?: NodeJS.Timeout; /** A newer version took its place. */ old?: true }

/**
 * Gives a plugin that is being written an address of its own on this computer, so any browser can show it: the one an
 * agent works with, or the user's with its developer tools. It is the same page with the same data and process as in
 * the sidebar. The address holds a secret, and nothing but the plugin's own interface can be reached with it.
 */
export function devServer(host: DevHost) {
  const secrets = new Map<string, string>(), pages = new Map<string, Open>()
  let port = 0, seed = ''
  const end = (token: string) => { const page = pages.get(token); if (!page) return; pages.delete(token); clearTimeout(page.timer); page.stream?.end(); host.close(token) }
  const tell = (page: Open, message: unknown) => { const data = 'data: ' + JSON.stringify(message) + '\n\n'; if (page.stream) page.stream.write(data); else if (page.waiting.length < 200) page.waiting.push(data) }
  const leaving = (token: string, page: Open) => { clearTimeout(page.timer); page.timer = setTimeout(() => end(token), GONE).unref() }

  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    guard(res)
    try {
      // The exact host defeats DNS rebinding. Without the secret there is nothing here.
      const name = '127.0.0.1:' + port, url = new URL(req.url ?? '/', 'http://' + name), [secret, token = '', area = ''] = url.pathname.slice(1).split('/')
      const key = [...secrets].find(([, s]) => s === secret)?.[0]
      if (req.headers.host !== name || !key) return json(res, null, 404)
      // For any browser: a page of ours around the plugin's. Nothing but the plugin itself fits into it, so a page that
      // may not use the network cannot leave for another address and take something along either.
      if (!token) {
        if (req.method !== 'GET') return json(res, null, 405)
        const theme = url.searchParams.get('theme')
        res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; frame-src http://${name}/${secret}/; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`)
        return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>唐伯虎插件 · 开发版</title><style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style><iframe src="/${secret}/page/${theme === 'dark' || theme === 'light' ? '?theme=' + theme : ''}" title="插件"></iframe>`)
      }
      if (token === 'page') {
        if (req.method !== 'GET') return json(res, null, 405)
        const caller: Caller = { id: 'dev', send: (channel, ...args) => { const page = pages.get(String(args[0])); if (channel === 'plugins:event' && page) tell(page, { event: args[1], value: args[2] }) }, onClose: () => {} }
        const opened = await host.open(caller, key).catch((error: Error) => error)
        if (opened instanceof Error) return void res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', Refresh: '2' }).end('<!doctype html><meta charset="utf-8"><title>插件还不能运行</title><p></p>'.replace('<p></p>', '<p>' + opened.message.replace(/[<&]/g, '') + '</p><p>修正后会自动重试。</p>'))
        const page: Open = { caller, key, waiting: [] }
        pages.set(opened.token, page)
        leaving(opened.token, page)
        return void res.writeHead(302, { Location: `/${secret}/${opened.token}/ui/${opened.page.split('/').map(encodeURIComponent).join('/')}?` + new URLSearchParams({ direct: '1', name: opened.name, look: host.look(url.searchParams.get('theme')) }) }).end()
      }
      const response = async () => {
        const range = req.headers.range, dest = req.headers['sec-fetch-dest'], closed = new AbortController()
        res.once('close', () => closed.abort())
        return host.serve(new Request(url, { method: req.method, signal: closed.signal, headers: { ...(range && { range }), ...(typeof dest === 'string' && { 'sec-fetch-dest': dest }) }, ...(req.method === 'POST' && { body: await bytes(req) }) }), url.pathname.slice(secret.length + 2))
      }
      const inner = host.within(token, area), of = inner && inner.token
      const ask = of ? url.pathname.split('/')[4] : area
      if (inner && !(of && (ask === 'call' || ask === 'events'))) return await send(res, await response())
      if (of && !pages.has(of)) pages.set(of, { caller: [...pages.values()].find((p) => p.key === key && !p.old)?.caller ?? { id: 'dev', send: () => {}, onClose: () => {} }, key, waiting: [] })
      await answerPage(req, res, { page: pages.get(of || token), token: of || token, area: ask, name, secret, key, response })
    } catch (error) {
      if (res.headersSent) return void res.destroy()
      json(res, { error: error instanceof Error ? error.message : String(error) }, 500)
    }
  }
  /** Files for a page. Only the page of ours may show one, unless it is inside another one, which has no origin to name. */
  const send = async (res: ServerResponse, response: Response, name?: string) => {
    for (const [header, value] of response.headers) res.setHeader(header, value)
    res.setHeader('Content-Security-Policy', (response.headers.get('Content-Security-Policy') ?? "default-src 'none'; sandbox").replace(/sandbox/, 'sandbox allow-downloads') + (name ? '; frame-ancestors http://' + name : ''))
    res.removeHeader('X-Frame-Options')
    res.writeHead(response.status)
    if (response.body) await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res).catch(() => {}); else res.end()
  }
  const answerPage = async (req: IncomingMessage, res: ServerResponse, { page, token, area, name, secret, key, response }: { page?: Open; token: string; area: string; name: string; secret: string; key: string; response: () => Promise<Response> }) => {
    // It was replaced by a newer version, or the client was started again.
    if (!page || page.old || page.key !== key) return area === 'ui' && req.method === 'GET' ? void res.writeHead(302, { Location: `/${secret}/page/` }).end() : json(res, null, 404)
    if (area === 'events' && req.method === 'GET') {
      clearTimeout(page.timer)
      page.stream?.end()
      page.stream = res
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' })
      res.write(': hello\n\n')
      for (const data of page.waiting.splice(0)) res.write(data)
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000).unref()
      return void res.once('close', () => { clearInterval(ping); if (page.stream === res) { page.stream = undefined; leaving(token, page) } })
    }
    if (area === 'call' && req.method === 'POST') {
      // The page has no origin, and a plain body keeps its request a simple one.
      res.setHeader('Access-Control-Allow-Origin', '*')
      const { method, args, error } = JSON.parse((await bytes(req, 64 * 1024 * 1024)).toString()) as { method?: string; args?: unknown[]; error?: string }
      if (typeof error === 'string') return host.report(page.caller, token, error), json(res, {})
      return json(res, await host.call(page.caller, token, String(method), Array.isArray(args) ? args : []).then((value) => ({ value: value ?? null }), (e) => ({ error: e instanceof Error ? e.message : String(e) })))
    }
    const program = serverPath(req.url, '/' + secret + '/')
    if (program) return await host.forward.request(req, res, program.token, program.path, 'computer')
    await send(res, await response(), name)
  }
  const server = createServer({ requestTimeout: 0 }, answer).on('upgrade', (req, socket, head) => {
    const secret = req.url?.split('/')[1] ?? '', program = serverPath(req.url, '/' + secret + '/'), page = program && pages.get(program.page)
    if (req.headers.host !== '127.0.0.1:' + port || !page || page.old || secrets.get(page.key) !== secret) return refuse(socket, '404 Not Found')
    void host.forward.upgrade(req, socket, head, program.token, program.path, 'computer').catch(() => socket.destroy())
  })
  let starting: Promise<void> | undefined
  return {
    /** Only once there is something to show. @param from stays on this computer, so an address is the same tomorrow */
    start: (from: () => Promise<string>) => starting ??= (async () => {
      seed = await from()
      for (const at of [PORT, 0]) {
        const error = await new Promise<NodeJS.ErrnoException | null>((done) => { server.once('error', done).listen(at, '127.0.0.1', () => { server.off('error', done); done(null) }) })
        if (!error) { port = (server.address() as AddressInfo).port; server.unref(); return }
        if (error.code !== 'EADDRINUSE' || !at) throw error
      }
    })(),
    url(key: string) {
      if (!port) return
      if (!secrets.has(key)) secrets.set(key, createHmac('sha256', seed).update(key).digest('hex').slice(0, 24))
      return `http://127.0.0.1:${port}/${secrets.get(key)}/`
    },
    /** Pages in browsers load the new version, like the one in the sidebar. One with unsaved work can still save. */
    changed(keys: string[]) { for (const page of pages.values()) if (keys.includes(page.key)) { page.old = true; tell(page, { reload: true }) } },
    look(value: unknown) { for (const page of pages.values()) tell(page, { event: 'look', value }) },
    close() { for (const token of [...pages.keys()]) end(token); server.close(); server.closeAllConnections() },
  }
}
