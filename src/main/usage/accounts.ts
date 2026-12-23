import { tmpdir } from 'node:os'
import { PRODUCT_NAME } from '@core/brand'
import type { AgentInstallation, AgentProvider } from '@core/agent'
import type { AccountUsage, AccountWindow } from '@core/usage'
import { ClaudeInbox } from '../agents/claudeInbox'
import { codexArgs, codexEnv } from '../agents/codexTransport'
import { bohu } from '../agents/bohuAccount'
import { cliEnvironment, executablePaths } from '../agents/discovery'
import { StdioRpc } from '../agents/transport'

const left = (used: number) => Math.max(0, Math.min(100, Math.round(100 - used)))
const usage = (provider: AgentProvider, windows: AccountWindow[], without: AccountUsage['state'] = 'none'): AccountUsage => ({ provider, windows, state: windows.length ? 'ok' : without, at: Date.now() })

/** Only percentages and times are kept. Account ids, plans and balances are not forwarded. */
export function codexLimits(snapshot: any): AccountUsage {
  return usage('codex', [snapshot?.primary, snapshot?.secondary].flatMap((w) => typeof w?.usedPercent === 'number'
    ? [{ minutes: Number(w.windowDurationMins) || 0, left: left(w.usedPercent), resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : null }] : []))
}
export function claudeLimits(limits: any): AccountUsage {
  return usage('claude', ([['five_hour', 300], ['seven_day', 10080], ['seven_day_opus', 10080, 'Opus'], ['seven_day_sonnet', 10080, 'Sonnet']] as const).flatMap(([key, minutes, model]) => {
    const w = limits?.[key], at = Date.parse(w?.resets_at ?? '')
    return typeof w?.utilization === 'number' ? [{ minutes, left: left(w.utilization), resetsAt: Number.isNaN(at) ? null : at, ...(model && { model }) }] : []
  }))
}

/** How someone without limits pays, if at all. Set when there is nothing to ask for. */
export function codexAccess(response: any): 'signedOut' | 'api' | undefined {
  if (response?.account) return response.account.type === 'chatgpt' ? undefined : 'api'
  // A provider of its own needs no OpenAI account.
  return response?.account === null ? response.requiresOpenaiAuth === false ? 'api' : 'signedOut' : undefined
}
export function claudeAccess(account: any): 'signedOut' | 'api' | 'none' {
  const set = (v: unknown) => typeof v === 'string' && !!v && v !== 'none'
  if (set(account?.apiKeySource) || (account?.apiProvider && account.apiProvider !== 'firstParty')) return 'api'
  return account && !set(account.tokenSource) && !account.email && !account.subscriptionType ? 'signedOut' : 'none'
}

/** On the 唐伯虎 account, what is left is that account's balance, as a share of all it was given. */
export function bohuLimits(wallet: { granted: number; remaining: number } | null | undefined): AccountUsage {
  if (!wallet) return usage('codex', [], 'failed')
  const left = wallet.granted > 0 ? Math.max(0, Math.min(100, Math.floor(wallet.remaining / wallet.granted * 100))) : 0
  return usage('codex', [{ minutes: 0, left, resetsAt: null, model: '唐伯虎' }])
}

async function readCodex(executable: string, env: NodeJS.ProcessEnv) {
  if (bohu.signedIn()) {
    const status = await bohu.status(true)
    if (status.signedIn) return bohuLimits(status.wallet)
  }
  const rpc = new StdioRpc(executable, codexArgs(false), codexEnv(env), tmpdir())
  try {
    await rpc.call('initialize', { clientInfo: { name: 'canvas_file_browser', title: PRODUCT_NAME, version: '0.1.0' }, capabilities: { experimentalApi: true } }, 10_000)
    rpc.send({ method: 'initialized', params: {} })
    const access = codexAccess(await rpc.call('account/read', { refreshToken: false }, 6000).catch(() => undefined))
    if (access) return usage('codex', [], access)
    return codexLimits((await rpc.call('account/rateLimits/read', { excludeResetCreditDetails: true }, 15_000))?.rateLimits)
  } finally { rpc.close() }
}
// Only the control handshake runs. No prompt is sent, and hooks and MCP servers stay off.
async function readClaude(executable: string, env: NodeJS.ProcessEnv) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const inbox = new ClaudeInbox()
  const run = query({ prompt: inbox.messages(), options: { pathToClaudeCodeExecutable: executable, cwd: tmpdir(), env, settingSources: ['user'], strictMcpConfig: true, persistSession: false, settings: { disableAllHooks: true } } })
  let timer: NodeJS.Timeout | undefined
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(Error('timeout')), 15_000) })
    // Still experimental in the SDK, so an older or newer CLI may not have it.
    const limits = await Promise.race([run.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }), late])
    if (limits?.rate_limits_available) return claudeLimits(limits.rate_limits)
    return usage('claude', [], claudeAccess(await Promise.race([run.accountInfo(), late])))
  } finally { clearTimeout(timer); inbox.close(); run.close() }
}
const read = async ({ provider, executable }: AgentInstallation) => {
  const env = cliEnvironment(executable!, await executablePaths())
  return (provider === 'codex' ? readCodex : readClaude)(executable!, env)
}

/** Asks the signed-in CLIs when a window opens, someone looks or has just used one. Never on a timer. */
export class Accounts {
  private known = new Map<AgentProvider, AccountUsage>()
  private asking = new Map<AgentProvider, Promise<void>>()
  constructor(private installed: () => AgentInstallation[], private changed: (all: AccountUsage[]) => void, private ask = read) {}
  get all() { return [...this.known.values()] }
  /** A running conversation brings news for free. A sparse update keeps the windows it does not mention. */
  update(next: AccountUsage) {
    if (next.state !== 'ok') return
    const old = this.known.get(next.provider)?.windows.filter((w) => !next.windows.some((n) => n.minutes === w.minutes && n.model === w.model)) ?? []
    this.known.set(next.provider, { ...next, windows: [...next.windows, ...old].sort((a, b) => a.minutes - b.minutes) })
    this.changed(this.all)
  }
  read(fresh = false, only?: AgentProvider): Promise<AccountUsage[]> {
    const wanted = this.installed().filter((i) => (!only || i.provider === only) && i.available && i.executable &&
      (fresh || this.asking.has(i.provider) || Date.now() - (this.known.get(i.provider)?.at ?? 0) > 60_000))
    return Promise.all(wanted.map((i) => {
      let asking = this.asking.get(i.provider)
      // What was known before stays visible when a later question fails.
      if (!asking) this.asking.set(i.provider, asking = this.ask(i).catch((): AccountUsage => ({ provider: i.provider, state: 'failed', windows: this.known.get(i.provider)?.windows ?? [], at: Date.now() }))
        .then((next) => { this.known.set(i.provider, next); this.asking.delete(i.provider); this.changed(this.all) }))
      return asking
    })).then(() => this.all)
  }
}
