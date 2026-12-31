import { promises as fs } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { BohuLogin, BohuStatus } from '@core/bohuAccount'
import { grantsFrom } from '@core/bohuAccount'
import type { Broadcast, Registry } from '../host'
import type { SecretStore } from '../media/settings'

// Signing in to the 唐伯虎 account makes Codex run on that account's own
// credits: the website backend hands this device a key for the Magpie
// gateway, and Codex is pointed at the gateway for this app's own child
// processes only. ~/.codex is never changed; signed out, Codex runs as before.

export const PROVIDER = 'tangbohu'
export const ENV_KEY = 'TANGBOHU_API_KEY'
const SITE = 'https://www.shinghan.com/canvas/api'
const PAGE = 'https://www.shinghan.com/canvas/account/'
const LOGIN_WAIT = 10 * 60_000
const CREDENTIAL_TTL = 10 * 60_000

interface Credential { baseUrl: string; apiKey: string; model: string; at: number }

class AccountError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

class BohuAccount {
  private file?: string
  private vault?: SecretStore
  private broadcast?: Broadcast
  private token: string | null = null
  private credential: Credential | null = null
  private last: BohuStatus = { signedIn: false }
  private open?: (url: string) => Promise<void>
  private waiting?: { server: Server; cancel: () => void; url?: string }

  /** Only the desktop app signs in: the browser edition has no safe place for the token. */
  async configure(userData: string, vault: SecretStore, broadcast: Broadcast, open?: (url: string) => Promise<void>) {
    this.open = open
    this.file = join(userData, 'bohu-account.bin')
    this.vault = vault
    this.broadcast = broadcast
    try {
      const bytes = await fs.readFile(this.file)
      if (vault.isEncryptionAvailable()) this.token = vault.decryptString(bytes) || null
      // Kept through the Keychain before: keep it with the app's own key from now on.
      if (this.token && vault.needsRewrite?.(bytes)) await this.save(this.token)
    } catch { this.token = null }
    this.last = { signedIn: !!this.token }
  }

  register({ handle }: Registry) {
    handle('account:status', (_, fresh?: boolean) => this.status(fresh === true))
    handle('account:login', (_, email: string, password: string) => this.login(String(email ?? ''), String(password ?? '')))
    handle('account:logout', () => this.logout())
    handle('account:browserLogin', () => this.browserLogin())
    handle('account:reopenLogin', () => this.show())
    handle('account:cancelLogin', () => { this.waiting?.cancel() })
    // The website's account center, in the system browser: balance, gifts and the account itself.
    handle('account:openCenter', async () => { await this.open?.(process.env.CANVAS_ACCOUNT_PAGE || PAGE) })
  }

  /** The website's backend. */
  base() { return (process.env.CANVAS_ACCOUNT_URL || SITE).replace(/\/$/, '') }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown, token = this.token): Promise<T> {
    let res: Response
    try {
      res = await fetch(this.base() + path, {
        method,
        headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new AccountError(0, '无法连接唐伯虎官网，请检查网络')
    }
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } }
    if (!res.ok) throw new AccountError(res.status, data.error?.message ?? '唐伯虎官网暂时不可用')
    return data as T
  }

  private async save(token: string | null) {
    this.token = token
    this.credential = null
    if (!this.file || !this.vault) return
    if (token) await fs.writeFile(this.file, this.vault.encryptString(token), { mode: 0o600 })
    else await fs.rm(this.file, { force: true })
  }

  private publish(status: BohuStatus) {
    const was = this.last.signedIn
    this.last = status
    this.broadcast?.('account:changed', status)
    if (was !== status.signedIn) for (const fn of this.watchers) fn()
  }

  private watchers: (() => void)[] = []
  /** Called when the account signs in or out. */
  watch(fn: () => void) { this.watchers.push(fn) }

  signedIn() { return !!this.token }
  /** The device token, for the generation service to charge this account's media credits. */
  deviceToken() { return this.token }

  async login(email: string, password: string): Promise<BohuStatus> {
    if (!this.vault?.isEncryptionAvailable()) throw new Error('这台电脑无法安全保存登录状态')
    const out = await this.call<{ token: string }>('POST', '/device/login', { email: email.trim(), password, device_name: hostname().slice(0, 60) || '桌面客户端' }, null)
    await this.save(out.token)
    return this.status(true)
  }

  /**
   * Signs in through the website, as desktop apps do: a listener on this
   * computer's loopback, a state and a PKCE challenge go to the account page;
   * once the user approves there, the browser comes back to the listener with
   * a one-time code, traded here for the device token. No password passes
   * through this app.
   */
  async browserLogin(): Promise<BohuStatus> {
    if (!this.vault?.isEncryptionAvailable()) throw new Error('这台电脑无法安全保存登录状态')
    if (!this.open) throw new Error('无法打开浏览器')
    this.waiting?.cancel()
    const verifier = randomBytes(48).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(18).toString('base64url')
    const server = createServer()
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as { port: number }).port
    const redirect = `http://127.0.0.1:${port}/callback`
    let cancel!: () => void
    const code = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待浏览器授权超时，请重新登录')), LOGIN_WAIT)
      cancel = () => { clearTimeout(timer); reject(new Error('已取消登录')) }
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', redirect)
        if (req.method !== 'GET' || url.pathname !== '/callback') { res.writeHead(404).end(); return }
        // Another page can't finish this sign-in: only the state this app made is answered.
        if (url.searchParams.get('state') !== state) { res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('授权请求不匹配', '请回到唐伯虎客户端重新点击登录。')); return }
        clearTimeout(timer)
        const error = url.searchParams.get('error'), got = url.searchParams.get('code')
        if (error || !got) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('已取消登录', '可以关闭这个页面，回到唐伯虎客户端。'))
          reject(new Error('已在浏览器中取消登录'))
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('已登录唐伯虎客户端', '可以关闭这个页面，回到客户端继续创作。', true))
        resolve(got)
      })
    })
    code.catch(() => {}) // awaited below; a cancel before that point mustn't go unhandled
    this.waiting = { server, cancel }
    try {
      const url = new URL(process.env.CANVAS_ACCOUNT_PAGE || PAGE)
      url.search = new URLSearchParams({ client: 'desktop', redirect_uri: redirect, state, code_challenge: challenge, device_name: hostname().slice(0, 60) || '桌面客户端' }).toString()
      this.waiting.url = url.href
      // Not awaited: a browser that hangs, or none at all, must not keep someone from opening the address by hand.
      void this.show()
      const got = await code
      const out = await this.call<{ token: string }>('POST', '/device/token', { code: got, code_verifier: verifier, redirect_uri: redirect }, null)
      await this.save(out.token)
      return await this.status(true)
    } finally {
      if (this.waiting?.server === server) this.waiting = undefined
      server.close()
    }
  }

  /** Tells the interface the address, then asks the system to open it. The address holds no secret: the verifier stays here. */
  private async show() {
    const waiting = this.waiting, url = waiting?.url
    if (!url) return
    const say = (failed: boolean) => { if (this.waiting === waiting) this.broadcast?.('account:browser', { url, failed } satisfies BohuLogin) }
    say(false)
    try { await this.open!(url) } catch { say(true) }
  }

  async logout(): Promise<BohuStatus> {
    if (this.token) await this.call('POST', '/device/logout', {}).catch(() => {})
    await this.save(null)
    const status = { signedIn: false }
    this.publish(status)
    return status
  }

  /** Who is signed in, their balance and gift. A token the site no longer knows signs out. */
  async status(fresh = false): Promise<BohuStatus> {
    if (!this.token) return { signedIn: false }
    if (!fresh && this.last.user && Date.now() - (this.last.at ?? 0) < 30_000) return this.last
    try {
      const me = await this.call<{ user: BohuStatus['user']; wallet: BohuStatus['wallet']; gift: { state: BohuStatus['gift'] }; records?: unknown }>('GET', '/device/me')
      const status: BohuStatus = { signedIn: true, user: me.user, wallet: me.wallet, gift: me.gift.state, grants: grantsFrom(me.records), at: Date.now() }
      this.publish(status)
      return status
    } catch (error) {
      if (error instanceof AccountError && error.status === 401) {
        await this.save(null)
        const status = { signedIn: false, error: '登录已失效，请重新登录' }
        this.publish(status)
        return status
      }
      return { ...this.last, signedIn: true, error: (error as Error).message }
    }
  }

  /** Fetches the gateway key before Codex starts, when signed in. */
  async prepare(): Promise<Credential | null> {
    if (!this.token) return null
    if (this.credential && Date.now() - this.credential.at < CREDENTIAL_TTL) return this.credential
    const out = await this.call<{ base_url: string; api_key: string; model: string }>('POST', '/device/credential', {})
      .catch((error) => {
        // The site forgot this device: sign out where the interface and generation can see it.
        if (error instanceof AccountError && error.status === 401) void this.save(null).then(() => this.publish({ signedIn: false, error: '登录已失效，请重新登录' }))
        throw new Error('唐伯虎账号：' + (error as Error).message)
      })
    if (!out.base_url || !out.api_key) throw new Error('唐伯虎账号：没有拿到网关凭证')
    this.credential = { baseUrl: out.base_url, apiKey: out.api_key, model: out.model || 'codex/gpt-6.3-astra', at: Date.now() }
    return this.credential
  }

  /** The model Codex runs on the account's credits; undefined when signed out. */
  model() { return this.token ? this.credential?.model : undefined }

  /** Arguments that point this Codex process at the gateway. Empty unless prepared and signed in. */
  codexArgs(): string[] {
    const c = this.token ? this.credential : null
    if (!c) return []
    const provider = `{name="唐伯虎",base_url=${JSON.stringify(c.baseUrl)},env_key="${ENV_KEY}",wire_api="responses",supports_websockets=false,requires_openai_auth=false}`
    return ['-c', `model_provider="${PROVIDER}"`, '-c', `model_providers.${PROVIDER}=${provider}`, '-c', `model=${JSON.stringify(c.model)}`]
  }

  /** The key travels in the environment, never on the command line. Only for Codex. */
  codexEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const c = this.token ? this.credential : null
    const next = { ...env }
    delete next[ENV_KEY]
    if (c) next[ENV_KEY] = c.apiKey
    return next
  }

  /** A gateway refusal for spent credits, said the account's way. */
  explain(message: string): string {
    if (!this.token) return message
    if (/\b429\b|usage.limit|rate.limit|quota|exceeded|spent/i.test(message)) return '唐伯虎积分已用完，请到官网查看余额或联系我们'
    if (/\b401\b|unauthorized|invalid api key/i.test(message)) { this.credential = null; return '唐伯虎账号的网关凭证已失效，请重试或重新登录' }
    return message
  }
}

export const bohu = new BohuAccount()

/** What the browser shows after coming back to this app. */
function page(title: string, text: string, ok = false) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 唐伯虎</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f9f8;color:#172925;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(88%,420px);padding:34px 30px;border-radius:24px;background:#fff;box-shadow:0 0 0 1px #e1e7e6,0 18px 50px #17292514;text-align:center}
i{display:grid;place-items:center;width:56px;height:56px;margin:0 auto 14px;border-radius:18px;font-style:normal;font-size:26px;background:${ok ? '#e7f5f0' : '#f1f4f3'};color:${ok ? '#0b715b' : '#6b7a78'}}
h1{margin:0 0 6px;font-size:21px}p{margin:0;color:#6b7a78}</style></head>
<body><main><i>${ok ? '✓' : '!'}</i><h1>${title}</h1><p>${text}</p></main></body></html>`
}
