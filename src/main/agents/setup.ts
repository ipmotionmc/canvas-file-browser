import { chatTransport, codexArgs, codexEnv } from './codexTransport'
import { bohu } from './bohuAccount'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PRODUCT_NAME } from '@core/brand'
import type { AgentInstallation } from '@core/agent'
import type { CodexSetup, SetupAction } from '@core/codexSetup'
import { cliEnvironment, executablePaths } from './discovery'
import { StdioRpc } from './transport'
import { codexAccountLabel } from './codexAccount'

type Open = (url: string) => Promise<void>
type Connection = Pick<StdioRpc, 'call' | 'onMessage' | 'onFailure'>

// Subscribe before making the request. Notifications can precede its response.
async function waitFor(rpc: Connection, signal: AbortSignal, timeout: number,
  begin: () => Promise<void>, done: (method: string, params: any) => boolean) {
  return new Promise<void>((resolve, reject) => {
    let finished = false
    const finish = (err?: Error) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      rpc.onFailure = rpc.onMessage = () => {}
      if (err) reject(err)
      else resolve()
    }
    const cancel = () => finish(Error('Cancelled'))
    const timer = setTimeout(cancel, timeout)
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    rpc.onFailure = finish
    rpc.onMessage = ({ method, params, id }) => {
      if (id != null) return finish(Error('Unexpected tool request'))
      try { if (done(method, params)) finish() } catch (e) { finish(e as Error) }
    }
    void begin().catch(finish)
  })
}

export async function login(rpc: Connection, open: Open, signal: AbortSignal) {
  await waitFor(rpc, signal, 180_000, async () => {
    const result = await rpc.call('account/login/start', { type: 'chatgpt' }, 8000)
    const link = new URL(result.authUrl)
    if (signal.aborted || link.protocol !== 'https:' || link.port || link.username || link.password ||
        !['auth.openai.com', 'chatgpt.com'].includes(link.hostname)) throw Error('Invalid login URL')
    await open(link.href)
  }, (method, p) => {
    if (method !== 'account/login/completed') return false
    if (p?.success !== true) throw Error('Login failed')
    return true
  })
}

// Explicit user action only. Test the same configured model the first chat will use.
// No project, chat history, dynamic tools, media credentials or persistent thread.
export async function testReply(rpc: Connection, cwd: string, signal: AbortSignal, transport = {}) {
  const { thread } = await rpc.call('thread/start', {
    ...transport, cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
    baseInstructions: 'This is a connectivity test. Reply only OK. Do not use tools or read files.',
    config: { web_search: 'disabled' },
  }, 12000)
  let answer = false
  await waitFor(rpc, signal, 45000, async () => {
    await rpc.call('turn/start', {
      threadId: thread.id, cwd, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false },
      input: [{ type: 'text', text: 'Reply only OK.', text_elements: [] }],
    }, 10000)
  }, (method, p) => {
    if (p?.threadId && p.threadId !== thread.id) return false
    if (method === 'error' && !p?.willRetry) throw Error(p?.error?.message)
    if (method === 'item/completed' && p?.item?.type === 'agentMessage' && p.item.text?.trim()) answer = true
    if (method !== 'turn/completed') return false
    if (p?.turn?.status !== 'completed' || !answer) throw Error(p?.turn?.error?.message ?? 'Empty response')
    return true
  })
}

export async function checkSetup(cli: AgentInstallation | undefined, action: SetupAction, open: Open,
  signal: AbortSignal): Promise<CodexSetup> {
  if (!cli?.executable) return { status: 'missing' }
  if (!cli.available) return { status: 'broken' }
  const version = cli.version?.replace(/^codex(?:-cli)?\s+/i, '').slice(0, 36)
  const cwd = await mkdtemp(join(tmpdir(), 'bohu-codex-'))
  let rpc: StdioRpc | undefined
  let account: string | undefined
  const stop = () => rpc?.close()
  try {
    const signedIn = bohu.signedIn() && !!(await bohu.prepare())
    const env = codexEnv(cliEnvironment(cli.executable, await executablePaths()))
    if (signal.aborted) return { status: 'unavailable' }
    rpc = new StdioRpc(cli.executable, codexArgs(action === 'test'), env, cwd)
    signal.addEventListener('abort', stop, { once: true })
    await rpc.call('initialize', { clientInfo: { name: 'canvas_file_browser', title: PRODUCT_NAME, version: '0.1.2' },
      capabilities: { experimentalApi: true } }, 7000)
    rpc.send({ method: 'initialized', params: {} })
    if (signedIn) {
      // The 唐伯虎 account needs no OpenAI sign-in: the gateway key is its login.
      account = '唐伯虎账号'
      if (action !== 'test') return { status: 'signedIn', version, account }
      await testReply(rpc, cwd, signal, {})
      return { status: 'ready', version, account }
    }
    if (action === 'login') await login(rpc, open, signal)
    const result = await rpc.call('account/read', { refreshToken: false }, 6000)
    if (result?.account === null) return { status: 'signedOut', version }
    if (!['chatgpt', 'apiKey', 'amazonBedrock'].includes(result?.account?.type)) return { status: 'unavailable', version }
    account = codexAccountLabel(result)
    if (action !== 'test') return { status: 'signedIn', version, account }
    await testReply(rpc, cwd, signal, await chatTransport(rpc, result.account.type))
    return { status: 'ready', version, account }
  } catch (error) {
    const message = String(error)
    const status = action === 'login' ? 'loginFailed'
      : /unauthorized|401\b|login required|token.*expired/i.test(message) ? 'signedOut'
      : /rate.limit|usage.limit|quota|429\b/i.test(message) ? 'limited'
      : /model.*(not supported|does not exist|unavailable|not found)/i.test(message) ? 'model'
      : 'unavailable'
    return { status, version, account: status === 'signedOut' ? undefined : account }
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}
