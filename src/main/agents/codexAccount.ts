import { PRODUCT_NAME } from '@core/brand'
import { homedir } from 'node:os'
import { cliEnvironment, executablePaths } from './discovery'
import { StdioRpc } from './transport'

const unknown = '暂时无法读取 CLI 登录信息'

// Only the short display label crosses IPC. Do not forward the account response,
// diagnostic output, workspace name or credentials to the renderer.
export function codexAccountLabel(response: unknown): string {
  if (!response || typeof response !== 'object' || !('account' in response)) return unknown
  const { account } = response
  if (account === null) return 'CLI 未报告已登录账号'
  if (!account || typeof account !== 'object' || !('type' in account)) return unknown
  if (account.type === 'apiKey') return '使用 API Key'
  if (account.type === 'amazonBedrock') return '使用 Amazon Bedrock'
  if (account.type !== 'chatgpt') return unknown
  const parts = ['ChatGPT']
  if ('email' in account && typeof account.email === 'string') {
    const match = /^([^@\s]+)@([\w.-]+)$/.exec(account.email)
    if (match) {
      const [, user, domain] = match
      parts.push((user.length > 1 ? user.slice(0, user.length > 3 ? 2 : 1) : '') + '•••@' + domain)
    }
  }
  if (
    'planType' in account &&
    typeof account.planType === 'string' &&
    /^[a-zA-Z0-9_-]{1,32}$/.test(account.planType) &&
    account.planType !== 'unknown'
  )
    parts.push(account.planType)
  return parts.join(' · ')
}

// Invoked only on explicit desktop re-detection, never during startup or for SaaS.
export async function checkCodexAccount(executable: string) {
  let rpc: StdioRpc | undefined
  try {
    const env = cliEnvironment(executable, await executablePaths())
    rpc = new StdioRpc(executable, ['app-server', '--listen', 'stdio://'], env, homedir())
    await rpc.call(
      'initialize',
      { clientInfo: { name: 'canvas_file_browser', title: PRODUCT_NAME, version: '0.1.0' } },
      4000
    )
    rpc.send({ method: 'initialized', params: {} })
    return codexAccountLabel(await rpc.call('account/read', { refreshToken: false }, 4000))
  } catch {
    return unknown
  } finally {
    rpc?.close()
  }
}
