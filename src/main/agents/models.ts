import { tmpdir } from 'node:os'
import { PRODUCT_NAME } from '@core/brand'
import { effortValue, type AgentInstallation, type AgentModel } from '@core/agent'
import { ClaudeInbox } from './claudeInbox'
import { codexCatalog } from './codex'
import { codexArgs, codexEnv } from './codexTransport'
import { bohu } from './bohuAccount'
import { cliEnvironment, executablePaths } from './discovery'
import { StdioRpc } from './transport'

const TIMEOUT = 15_000

/** What is configured wins over the catalog's own recommendation: it is what an untouched turn runs. The configured level goes for every model. */
export async function codexModels(rpc: Pick<StdioRpc, 'call'>): Promise<AgentModel[]> {
  const config = await rpc.call('config/read', { includeLayers: false }, 5000).then(r => r?.config, () => undefined)
  const configured = config?.model, level = effortValue(config?.model_reasoning_effort)
  const models: AgentModel[] = []
  let recommended: string | undefined
  for await (const item of codexCatalog(rpc)) {
    if (item.isDefault) recommended ??= item.model
    const efforts = (Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts : [])
      .map(option => effortValue(option?.reasoningEffort)).filter((e): e is string => !!e)
    const defaultEffort = efforts.length ? level ?? effortValue(item.defaultReasoningEffort) : undefined
    if (!models.some(m => m.id === item.model)) models.push({ id: item.model, label: item.displayName?.trim() || item.model,
      ...(efforts.length && { efforts }), ...(defaultEffort && { defaultEffort }) })
  }
  const id = typeof configured === 'string' && configured ? configured : recommended
  if (id && !models.some(m => m.id === id)) models.unshift({ id, label: id })
  return models.map(m => m.id === id ? { ...m, isDefault: true } : m)
}

interface ClaudeRow { value: string; displayName?: string; resolvedModel?: string; supportsEffort?: boolean; supportedEffortLevels?: unknown[] }
/** Claude repeats its recommendation as a "default" alias. Mark the real row instead of listing it twice. */
export function claudeModels(rows: ClaudeRow[], applied?: string): AgentModel[] {
  const alias = rows.find(r => r.value === 'default')
  const current = applied ?? alias?.resolvedModel
  const named = rows.filter(r => r !== alias)
  const list = alias && !named.some(r => r.resolvedModel === alias.resolvedModel) ? rows : named
  const active = list.find(r => r.value === current) ?? list.find(r => r.resolvedModel === current)
  const models = list.map(r => ({
    id: r.value, label: r.displayName?.trim() || r.value, ...claudeEfforts(r),
    ...(r.resolvedModel && { resolved: r.resolvedModel }), ...(r === active && { isDefault: true }),
  }))
  return current && !active ? [{ id: current, label: current, isDefault: true }, ...models] : models
}

function claudeEfforts(row: ClaudeRow): Pick<AgentModel, 'efforts'> {
  if (row.supportsEffort === false) return {}
  const efforts = (row.supportedEffortLevels ?? []).map(effortValue).filter((e): e is string => !!e)
  return efforts.length ? { efforts } : {}
}

interface ClaudeSettings { applyFlagSettings(settings: { model: string }): Promise<unknown>; getSettings?: () => Promise<any> }
/** Each model has a level of its own, which the person's settings can change. The CLI tells it for the model it would run,
 * so it is given one after the other, in this process only. A level nobody told stays unknown. */
export async function claudeDefaults(run: ClaudeSettings, models: AgentModel[]): Promise<AgentModel[]> {
  const levels = new Map<string, string>()
  let timer: NodeJS.Timeout | undefined
  const ask = async () => {
    for (const model of models) {
      if (!model.efforts) continue
      const id = model.id === 'default' ? model.resolved : model.id
      if (!id) continue
      await run.applyFlagSettings({ model: id })
      const applied = (await run.getSettings?.())?.applied, level = effortValue(applied?.effort)
      if (level && (applied.model === id || applied.model === model.resolved)) levels.set(model.id, level)
    }
  }
  await Promise.race([ask().catch(() => { /* An older CLI does not tell. */ }), new Promise<void>(done => { timer = setTimeout(done, 3000) })])
  clearTimeout(timer)
  return models.map(m => levels.has(m.id) ? { ...m, defaultEffort: levels.get(m.id) } : m)
}

/** The 唐伯虎 gateway's model reports no levels. These three are what every reasoning model takes. */
export const GATEWAY_EFFORTS = ['low', 'medium', 'high']

async function readCodex(executable: string, env: NodeJS.ProcessEnv) {
  const rpc = new StdioRpc(executable, codexArgs(false), codexEnv(env), tmpdir())
  try {
    await rpc.call('initialize', { clientInfo: { name: 'canvas_file_browser', title: PRODUCT_NAME, version: '0.1.0' },
      capabilities: { experimentalApi: true } }, TIMEOUT)
    rpc.send({ method: 'initialized', params: {} })
    return await codexModels(rpc)
  } finally { rpc.close() }
}

// Only the control handshake runs. No prompt is sent, and hooks and MCP servers stay off.
async function readClaude(executable: string, env: NodeJS.ProcessEnv) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const inbox = new ClaudeInbox()
  const run = query({ prompt: inbox.messages(), options: {
    pathToClaudeCodeExecutable: executable, cwd: tmpdir(), env, settingSources: ['user'],
    strictMcpConfig: true, persistSession: false, settings: { disableAllHooks: true },
  } })
  let timer: NodeJS.Timeout | undefined
  const read = async () => {
    const rows = await run.supportedModels()
    if (!Array.isArray(rows)) return []
    // Not in the SDK's public types yet; the alias row covers CLIs without it.
    const settings = await (run as { getSettings?: () => Promise<any> }).getSettings?.().catch(() => undefined)
    const applied = settings?.applied?.model
    return claudeDefaults(run as unknown as ClaudeSettings, claudeModels(rows, typeof applied === 'string' && applied ? applied : undefined))
  }
  try {
    return await Promise.race([read(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('读取模型列表超时')), TIMEOUT)
    })])
  } finally { clearTimeout(timer); inbox.close(); run.close() }
}

/** Ask the installed CLI, so the list always matches its version and signed-in account. */
export async function listModels({ provider, executable }: AgentInstallation): Promise<AgentModel[]> {
  if (!executable) throw Error('未检测到 CLI')
  if (provider === 'codex' && bohu.signedIn()) {
    // The account's gateway serves the model its key allows; the CLI's own catalog doesn't apply.
    const credential = await bohu.prepare()
    // The account already says who pays; the picker has room for the model's own name only.
    if (credential) return [{ id: credential.model, label: credential.model.replace(/^codex\//, ''), isDefault: true, efforts: GATEWAY_EFFORTS }]
  }
  const env = cliEnvironment(executable, await executablePaths())
  const models = await (provider === 'codex' ? readCodex : readClaude)(executable, env)
  if (!models.length) throw Error('CLI 未返回模型列表，请检查版本和登录账号')
  return models
}
