import { createServer } from 'node:http'

/** What the browser shows after coming back to this app. */
function page(title: string, text: string, ok = false) {
  const safe = (value: string) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(title)} · 唐伯虎</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f9f8;color:#172925;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(88%,420px);padding:34px 30px;border-radius:24px;background:#fff;box-shadow:0 0 0 1px #e1e7e6,0 18px 50px #17292514;text-align:center}
i{display:grid;place-items:center;width:56px;height:56px;margin:0 auto 14px;border-radius:18px;font-style:normal;font-size:26px;background:${ok ? '#e7f5f0' : '#f1f4f3'};color:${ok ? '#0b715b' : '#6b7a78'}}
h1{margin:0 0 6px;font-size:21px}p{margin:0;color:#6b7a78}</style></head>
<body><main><i>${ok ? '✓' : '!'}</i><h1>${safe(title)}</h1><p>${safe(text)}</p></main></body></html>`
}

export interface BrowserReturn {
  /** Where the website sends the browser to: this computer only, once. */
  redirect: string
  /** What it came back with. Always a code. */
  answer: Promise<{ code: string; state: string }>
  cancel(): void
}
/**
 * Waits for the browser to come back from a sign-in on a website, as desktop apps do: a listener on the loopback of this
 * computer. A code that arrives is worth nothing without the PKCE verifier, which whoever started the sign-in keeps.
 */
export async function browserReturn({ path, state, wait, done }: { path: string; state: string; wait: number; /** Shown in the browser. */ done: { title: string; text: string } }): Promise<BrowserReturn> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`
  let cancel!: () => void
  const answer = new Promise<{ code: string; state: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待浏览器授权超时，请重新登录')), wait)
    cancel = () => { clearTimeout(timer); reject(new Error('已取消登录')) }
    server.on('request', (req, res) => {
      // Anybody on this computer can send anything here. What is no address is no answer either.
      let url: URL
      try { url = new URL(req.url ?? '/', redirect) } catch { res.writeHead(400, { Connection: 'close' }).end(); return }
      const say = (status: number, title: string, text: string, ok?: boolean) => res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }).end(page(title, text, ok))
      if (req.method !== 'GET' || url.pathname !== path) { res.writeHead(404).end(); return }
      // Another page can't finish this sign-in: only the state this app made is answered.
      if (url.searchParams.get('state') !== state) return void say(400, '授权请求不匹配', '请回到唐伯虎客户端重新点击登录。')
      clearTimeout(timer)
      const code = url.searchParams.get('code')
      if (url.searchParams.get('error') || !code) {
        say(200, '已取消登录', '可以关闭这个页面，回到唐伯虎客户端。')
        return reject(new Error('已在浏览器中取消登录'))
      }
      say(200, done.title, done.text, true)
      resolve({ code, state })
    })
  }).finally(() => { server.close() })
  // Awaited by the caller; a cancel before that point mustn't go unhandled.
  answer.catch(() => {})
  return { redirect, answer, cancel }
}
