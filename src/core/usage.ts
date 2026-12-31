import type { AgentProvider } from './agent'
import type { MediaKind } from './mediaModels'

/** Tokens as the providers bill them. Input includes what came from the cache. */
export interface TokenCount { input: number; cached: number; output: number }
export type ModelTokens = Record<string, TokenCount>
export interface ContextUse {
  used: number
  window: number
  /** The model whose limit it is, when the CLI tells. */
  model?: string
  /** Where the CLI compacts by itself. */
  compactAt?: number
  /** What fills it, when the CLI tells. Together they are about `used`. */
  parts?: Partial<Record<ContextPart, number>>
  /** The tools whose calls and results take most of it. */
  tools?: { name: string; tokens: number }[]
  /** The limit somebody chose for it. */
  limit?: number
  /** What the model itself holds. The window can be smaller, by a choice made here or by the CLI's own. */
  full?: number
  /** Kept free to write the summary in. */
  buffer?: number
  /** Tools the CLI knows by name and reads up on when it needs them. Not in the context. */
  later?: { mcp?: number; system?: number }
  /** At least this much is conversation, whatever the results are thought to take. */
  said?: number
  /** The parts are worked out here, because the CLI tells only the total. */
  estimated?: true
  /** The names behind the parts. Kept apart from the report, which is read once a second. */
  lists?: ContextLists
}
export const contextParts = ['results', 'talk', 'rest', 'tools', 'mcp', 'prompt', 'system', 'skills', 'notes', 'agents', 'memory'] as const
export interface ContextItem { name: string; /** The server of a tool or the folder of a file. */ from?: string; tokens: number }
export const contextLists = ['tools', 'mcp', 'memory', 'skills', 'later'] as const
export type ContextLists = Partial<Record<typeof contextLists[number], ContextItem[]>>
/** What there is to see and set about one conversation's context. */
export interface ContextAnswer { lists?: ContextLists; /** Tokens to work within, for every conversation with this CLI here. Without one the CLI decides. */ limit?: number }
/** Limits a person can choose. Claude Code takes 100,000 to 1,000,000. */
export const contextLimits: Record<AgentProvider, readonly number[]> = { claude: [200_000, 300_000, 500_000, 700_000, 1_000_000], codex: [100_000, 150_000, 200_000, 300_000, 400_000, 500_000, 700_000] }
/** Those the model has room for. More would change nothing. The CLI may work within less than the model holds, so its
 * window alone says little: only Codex always tells the model's own. The one in use stays, chosen with another model. */
export function limitChoices(provider: AgentProvider, use: Pick<ContextUse, 'window' | 'full'>, chosen?: number) {
  const full = use.full ?? (provider === 'codex' ? use.window : Infinity)
  return contextLimits[provider].filter((n) => n === chosen || n <= full)
}
type Measured = { role: string; title?: string; tokens?: number; compact?: { failed?: string } }
/** What fills the context. A CLI guesses what each result takes from its text, often far too little. What the steps
 * really added was measured, so it counts wherever it is known, and is all there is for a CLI that tells only the total. */
export function contextDetail(use: ContextUse, messages: readonly Measured[]) {
  let from = messages.length
  while (from && (!messages[from - 1].compact || messages[from - 1].compact!.failed)) from--
  const steps = messages.slice(from).filter((m) => m.role === 'tool' && m.tokens)
  const measured = Math.min(use.used, steps.reduce((n, m) => n + m.tokens!, 0)), parts = { ...use.parts }, told = parts.results ?? 0
  if (!measured || (measured <= told && use.tools)) return { parts, tools: use.tools ?? [] }
  // Results that were cleared since are still in the measured sum. They do not take the place of what was said.
  const talk = parts.talk ?? 0, said = Math.min(talk, use.said ?? (use.estimated ? talk : 0))
  parts.results = use.parts ? Math.max(told, Math.min(measured, told + talk - said)) : measured
  if (use.parts) parts.talk = (parts.talk ?? 0) - (parts.results - told)
  else parts.rest = use.used - measured
  const tools = new Map<string, number>()
  for (const m of steps) tools.set(m.title ?? '', (tools.get(m.title ?? '') ?? 0) + m.tokens!)
  return { parts, tools: [...tools].map(([name, n]) => ({ name, tokens: n })).sort((a, b) => b.tokens - a.tokens) }
}
export type ContextPart = typeof contextParts[number]
/** A picture has no text to go by. This is about what one takes. */
export const pictureSize = 6000
/** Splits what several results added together, by how long each of them is. */
export function shareTokens(total: number, sizes: number[]) {
  const all = sizes.reduce((a, b) => a + b, 0)
  return sizes.map((n) => Math.round(total * (all ? n / all : 1 / sizes.length)))
}

/** What a runner knows so far about the turn it is running. */
export type UsageUpdate = { context?: ContextUse } & (
  /** Everything this turn used. Replaces what was reported before. */
  | { models: ModelTokens; thread?: undefined }
  /** Totals of a whole provider conversation, which can include turns before this one. */
  | { models: ModelTokens; thread: string; from?: string; turn: ModelTokens })

/** Where tokens are paid: a signed-in CLI for now, later also an account of this application. */
export type UsageSource = AgentProvider
export interface UsageRow extends TokenCount { day: string; source: UsageSource; model: string; project: string; session: string; title: string }
export interface MadeRow { day: string; kind: MediaKind; model: string; project: string; session: string; title: string; count: number }
export interface UsageReport { rows: UsageRow[]; made: MadeRow[]; context: Record<string, ContextUse> }

/** How much of a subscription is left. It counts everything done with that account, not only here. */
export interface AccountWindow { minutes: number; left: number; resetsAt: number | null; model?: string }
/** api: billed by use, so there is no limit to show. none: signed in, but the CLI reports no limits. */
export interface AccountUsage { provider: AgentProvider; state: 'ok' | 'none' | 'api' | 'signedOut' | 'failed'; windows: AccountWindow[]; at: number }

export const noTokens = (): TokenCount => ({ input: 0, cached: 0, output: 0 })
export const tokens = (t: TokenCount) => t.input + t.output
export const addTokens = (a: TokenCount, b: TokenCount): TokenCount => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output })
const fields = ['input', 'cached', 'output'] as const

/** Growth since an earlier total. A total that shrank was started over, so all of it is new. */
export function tokensSince(total: ModelTokens, base: ModelTokens): ModelTokens {
  const restarted = Object.entries(base).some(([model, old]) => fields.some((f) => (total[model]?.[f] ?? 0) < old[f]))
  const result: ModelTokens = {}
  for (const [model, now] of Object.entries(total)) {
    const old = restarted ? undefined : base[model]
    const grown = { input: now.input - (old?.input ?? 0), cached: now.cached - (old?.cached ?? 0), output: now.output - (old?.output ?? 0) }
    if (tokens(grown) > 0) result[model] = grown
  }
  return result
}

/** The day someone sees on their own calendar. */
export function dayOf(at: number) {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export type UsageRange = 'today' | 'week' | 'month' | 'days30' | 'days60'
/** A stretch that ends today, or one day by its date. */
export type UsageSpan = UsageRange | `${number}-${string}`
export type UsageGroup = 'project' | 'model' | 'session'
export function rangeDays(range: UsageSpan, now = Date.now()) {
  const today = new Date(now), count = { today: 1, week: 7, month: today.getDate(), days30: 30, days60: 60 }[range as UsageRange]
  if (!count) return [range as string]
  return Array.from({ length: count }, (_, i) => dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - count + 1 + i, 12).getTime()))
}

export interface UsageLine { key: string; name: string; note: string; tokens: number; made: number }
export function summarizeUsage(report: UsageReport, range: UsageSpan, group: UsageGroup, now = Date.now()) {
  const days = rangeDays(range, now), within = new Set(days)
  const rows = report.rows.filter((r) => within.has(r.day)), made = report.made.filter((r) => within.has(r.day))
  const total = rows.reduce(addTokens, noTokens())
  const bySource: Partial<Record<UsageSource, number>> = {}, byKind: Record<MediaKind, number> = { image: 0, video: 0, audio: 0 }
  const perDay = new Map(days.map((day) => [day, { day, codex: 0, claude: 0, image: 0, video: 0, audio: 0 }]))
  const lines = new Map<string, UsageLine>()
  const line = (r: UsageRow | MadeRow, note: string) => {
    const project = r.project.split(/[\\/]/).filter(Boolean).pop() ?? r.project
    const [key, name, extra] = group === 'project' ? [r.project, project, ''] : group === 'session' ? [r.session, r.title, project] : [JSON.stringify([r.model, note]), r.model, note]
    let value = lines.get(key)
    if (!value) lines.set(key, value = { key, name, note: extra, tokens: 0, made: 0 })
    return value
  }
  for (const r of rows) {
    const n = tokens(r)
    bySource[r.source] = (bySource[r.source] ?? 0) + n
    perDay.get(r.day)![r.source] += n
    line(r, r.source).tokens += n
  }
  for (const r of made) {
    byKind[r.kind] += r.count
    perDay.get(r.day)![r.kind] += r.count
    line(r, r.kind).made += r.count
  }
  return { total, bySource, byKind, days: [...perDay.values()], lines: [...lines.values()] }
}

/** The tightest limit that still applies. A window past its reset has started over. */
export function tightest(accounts: AccountUsage[], now = Date.now()) {
  return accounts.flatMap((a) => a.state === 'ok' ? a.windows.filter((w) => w.resetsAt === null || w.resetsAt > now).map((w) => ({ ...w, provider: a.provider })) : [])
    .sort((a, b) => a.left - b.left || (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0]
}
export const lowQuota = 20

/** Short enough for a sidebar, exact while the number is small. */
export function tokenText(n: number, locale = 'zh-CN') {
  n = Math.round(n)
  const short = (value: number) => value >= 100 ? Math.round(value).toLocaleString('en-US') : String(Math.round(value * 10) / 10)
  if (locale === 'en') return n < 10_000 ? n.toLocaleString('en-US') : n < 1_000_000 ? short(n / 1000) + 'K' : short(n / 1_000_000) + 'M'
  if (n >= 100_000_000) return String(Math.round(n / 1_000_000) / 100) + (locale === 'zh-TW' ? ' 億' : ' 亿')
  return n < 10_000 ? n.toLocaleString('en-US') : short(n / 10_000) + (locale === 'zh-TW' ? ' 萬' : ' 万')
}

/** Everything in the range, one line per day, model and conversation. */
export function usageCsv(report: UsageReport, range: UsageSpan, now = Date.now()) {
  const within = new Set(rangeDays(range, now))
  // A title is free text. A spreadsheet must not run it as a formula.
  const cell = (v: string | number) => typeof v === 'number' ? String(v) : '"' + v.replace(/^([=+\-@\t\r])/, "'$1").replaceAll('"', '""') + '"'
  const lines = [['日期', '来源', '模型', '项目', '会话', '输入 Token', '其中缓存', '输出 Token', '生成次数'],
    ...report.rows.filter((r) => within.has(r.day)).map((r) => [r.day, r.source, r.model, r.project, r.title, r.input, r.cached, r.output, 0]),
    ...report.made.filter((r) => within.has(r.day)).map((r) => [r.day, r.kind, r.model, r.project, r.title, 0, 0, 0, r.count])]
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}
