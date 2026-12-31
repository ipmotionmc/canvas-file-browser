export type AgentProvider = 'codex' | 'claude'
export type WorkspaceView = 'workspace' | 'split' | 'conversation'
export type AgentStatus = 'idle' | 'starting' | 'running' | 'waiting' | 'completed' | 'stopped' | 'failed'
export const agentBusy = (status: AgentStatus) => ['starting', 'running', 'waiting'].includes(status)
export const AGENT_LABELS: Record<AgentProvider, string> = { codex: 'Codex', claude: 'Claude Code' }

export interface AgentInstallation {
  provider: AgentProvider
  available: boolean
  executable?: string
  version?: string
  accountLabel?: string
  error?: string
}
/** resolved is the full model name behind an alias such as "opus". */
export interface AgentModel {
  id: string; label: string; resolved?: string; isDefault?: boolean
  /** Thinking levels the model takes, in the CLI's order. Empty when it has none to choose. */
  efforts?: string[]
  /** The level a turn uses when none is chosen. */
  defaultEffort?: string
}
/** Thinking levels both CLIs name. Anything else is passed as is. */
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const effortValue = (value: unknown) => typeof value === 'string' && /^[a-z]{1,16}$/.test(value) ? value : undefined
export function findModel(models: AgentModel[] | undefined, id: string) {
  const base = id.replace(/\[[^\]]*\]$/, '')
  return models?.find(m => m.id === id) ?? models?.find(m => m.resolved === id) ??
    models?.find(m => m.id === base || m.resolved === base)
}
export interface AgentReference { path: string; name: string; kind: 'file' | 'dir' }
/** A picture pasted into the composer: its bytes in base64, and where it came from when it was a copied file. */
export interface PastedImage { data: string; name?: string; path?: string }
/** Snapshot the selected instructions for this turn, including retries after a skill edit. */
export interface AgentSkill { title: string; instructions: string; /** The skill in a folder that it came from, for the files beside its instructions. */ id?: string }
export interface BrowserStep {
  kind: import('./douyin').CaptureRequest['kind'] | 'open'
  file?: AgentReference
}
export interface AgentMessage {
  /** An additional user instruction within the same tool run. */
  steering?: boolean
  assemblyStep?: { file?: AgentReference; sequenceId?: string; stopped?: boolean; board?: import('./media').SequenceBoard }
  browserStep?: BrowserStep
  id: string
  role: 'user' | 'assistant' | 'tool' | 'notice'
  text: string
  at: number
  references?: AgentReference[]
  skill?: AgentSkill
  replyLanguage?: import('./preferences').Locale
  title?: string
  state?: 'running' | 'completed' | 'failed'
  /** Content-addressed screenshots returned by a tool, stored beside the session. */
  images?: string[]
  /** What a tool step did, when the agent reported it. Older steps are described from their text. */
  step?: ToolStep
  /** When a tool step finished. */
  endedAt?: number
  /** What its result added to the context. */
  tokens?: number
  /** What the user had in front of them in the project of a plugin. */
  context?: import('./plugins').ProjectContext[]
  /** What the tools of such a project changed in this turn. Each can be taken back by its plugin. */
  projectChange?: { plugin: string; items: ProjectChange[] }
  /** Questions the agent asked in this reply, answered by the user's next message. Codex asks this way. */
  ask?: AgentQuestion[]
  /** What was asked and what the user answered, kept in the conversation once the question card closes. */
  answered?: AnsweredQuestions
  /** A notice that the conversation was summarized, and how full it was before and after. */
  compact?: { automatic?: boolean; from?: number; to?: number; /** It was not, and why. */ failed?: string }
}
/** A question card after it was answered or skipped: each question with the user's answer. */
export interface AnsweredQuestions {
  title: string
  skipped?: boolean
  purpose?: 'generation'
  questions: { question: string; header?: string; answer: string[] }[]
}
const marked = /\s*[(（]\s*(recommended|推荐)\s*[)）]\s*/i
/** Questions Codex asks at the end of a reply: a title and plain options, one of them maybe marked （推荐） with what it means after. */
export function asyncQuestions(raw: unknown): AgentQuestion[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 10).flatMap((q, i) => {
    if (!q || typeof q !== 'object' || typeof (q as { title?: unknown }).title !== 'string' || !(q as { title: string }).title.trim()) return []
    const options = Array.isArray((q as { options?: unknown }).options) ? (q as { options: unknown[] }).options.flatMap(o => {
      if (typeof o !== 'string' || !o.trim()) return []
      // Answering says the option as the agent wrote it, so two options that look alike stay apart.
      const value = o.replace(marked, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000)
      const at = o.search(marked)
      // "Nano Banana 2 擅长暖光…": a name with Latin letters, then what it means. "16:9 横版…" stays whole.
      const named = at < 0 && o.match(/^([\x20-\x7E]*[A-Za-z][\x20-\x7E]*?)\s+([\u3400-\u9fff].*)$/s)
      if (named) return [{ ...agentOption(named[1])!, description: named[2].slice(0, 1000), value }]
      if (at < 0) return [agentOption(o)!]
      const description = o.slice(at).replace(marked, '').trim()
      return [{ ...agentOption(o.slice(0, at))!, recommended: true, ...(description && { description: description.slice(0, 1000) }), value }]
    }).slice(0, 12) : []
    return [{ id: 'q' + i, question: (q as { title: string }).title.slice(0, 2000), other: true, ...(options.length && { options }) }]
  })
}
/** The user's answers to such questions, written as the message that answers them. */
export const askReply = (questions: AgentQuestion[], answers: Record<string, string[]>) =>
  questions.map(q => `${q.header ?? q.question}：${(answers[q.id] ?? []).join('、')}`).join('\n')
/** The record of a closed question card, or nothing when the request was no question. */
export function answeredQuestions(request: Pick<AgentRequest, 'kind' | 'title' | 'questions' | 'purpose'>, answer: AgentAnswer): AnsweredQuestions | undefined {
  if (request.kind !== 'question' || !request.questions?.length) return
  return {
    title: request.title, ...(!answer.approved && { skipped: true }), ...(request.purpose && { purpose: request.purpose }),
    // Steps after one the user ended the card with were never asked.
    questions: request.questions.filter(q => !answer.approved || !answer.answers || q.id in answer.answers).map(q => ({ question: q.question, ...(q.header && { header: q.header }),
      // A secret is never written into the conversation.
      // An option answers with its value; the record shows it as the user saw it.
      answer: !answer.approved ? [] : q.secret ? ['••••••'] : (answer.answers?.[q.id] ?? []).map(a => (q.options?.find(o => o.value === a)?.label ?? a).slice(0, 2000)).slice(0, 20) })),
  }
}
/** The same in plain words, for search, export and anything that reads only the text. */
export const answeredText = (a: AnsweredQuestions) => a.questions.map(q => `问：${q.question}\n答：${a.skipped ? '（跳过）' : q.answer.join('、') || '（未回答）'}`).join('\n')
/** `id` takes it back, or brings it back once it was undone. */
export interface ProjectChange { id: string; text: string; /** Where it happened. */ tab?: string; undone?: true }
/** A tool step in terms a person reads: which files, folder, search or command. */
export interface ToolStep {
  kind: 'read' | 'list' | 'search' | 'command' | 'edit' | 'image' | 'web' | 'fetch' | 'video'
  /** Files, a folder, a search term or a web address. */
  targets?: string[]
  /** The command as typed, without the shell that ran it. */
  command?: string
  /** Where the output starts in the message text, which keeps the command before it. */
  outputAt?: number
  exitCode?: number
}
export interface AgentFileChange { path: string; name: string; kind: 'added' | 'modified' | 'deleted' }
/** One choice of a question, as the asking agent wrote it. */
export interface AgentOption { label: string; description?: string; preview?: string; recommended?: boolean
  /** What answering with it says, where that differs from the label: the agent's own words for the option. */
  value?: string }
/** A question an agent asks the user, shown one step at a time. Claude Code and Codex both ask this way. */
export interface AgentQuestion {
  id: string
  question: string
  /** A short name for the step, such as 模型 or 画幅. */
  header?: string
  options?: AgentOption[]
  secret?: boolean
  multiple?: boolean
  /** The user may write an answer of their own instead of picking one. */
  other?: boolean
  /** How that choice reads, where 其他 / 自己写 says too little, and what its field suggests writing. */
  otherLabel?: string
  otherHint?: string
  otherPlaceholder?: string
  /** An answer of the user's own here ends the card: the steps after it are not asked. */
  otherEnds?: boolean
}
export type ApprovalMode = 'ask' | 'turn' | 'session'
const recommended = /\s*[(（]\s*(recommended|推荐)\s*[)）]\s*$/i
/** An option as a CLI sent it. Claude Code marks the one it suggests by ending its label with "(Recommended)". */
export function agentOption(raw: unknown): AgentOption | undefined {
  const o = typeof raw === 'string' ? { label: raw } : raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined
  if (!o || typeof o.label !== 'string' || !o.label.trim()) return
  const label = o.label.replace(recommended, '')
  const text = (v: unknown, most: number) => typeof v === 'string' && v.trim() ? v.slice(0, most) : undefined
  return { label: label.slice(0, 200), ...(text(o.description, 1000) && { description: text(o.description, 1000) }), ...(text(o.preview, 8000) && { preview: text(o.preview, 8000) }),
    ...((recommended.test(o.label) || o.recommended === true) && { recommended: true }) }
}
export interface AgentRequest {
  id: string
  kind: 'approval' | 'question'
  title: string
  detail: string
  autoEligible?: boolean
  turnApproval?: 'command' | 'files'
  cancelOnDeny?: boolean
  /** What happens then, in place of "allow". */
  action?: string
  questions?: AgentQuestion[]
  /** Asked by this client rather than by the agent: before a generation is paid for. */
  purpose?: 'generation'
}
export interface AgentAnswer { approved: boolean; allowForTurn?: boolean; answers?: Record<string, string[]> }
/** Where a conversation branched off. The source may live in another project or on another computer. */
export interface SessionOrigin { session: string; message: string; at: number }
export interface AgentSession {
  origin?: SessionOrigin
  projectRoot?: string
  id: string
  title: string
  /** Who named the conversation: its agent, or the user. Unset is the first message's own words. */
  titleSource?: 'agent' | 'user'
  provider: AgentProvider
  cwd: string
  providerSessionId?: string
  mediaToolsVersion?: number
  /** Chosen by the user. Unset follows the CLI's own configuration. */
  model?: string
  /** Last model the CLI reported for this conversation. */
  usedModel?: string
  /** Thinking level chosen by the user. Unset leaves it to the model. */
  effort?: string
  createdAt: number
  updatedAt: number
  status: AgentStatus
  activity: string
  /** Where the activity line came from while running: the model's own thinking or its plan. */
  activityKind?: 'thinking' | 'plan'
  messages: AgentMessage[]
  /** On a phone: known by name only, its messages have not been read. */
  partial?: boolean
  /** On a phone: the beginning of the last message, for the list. */
  preview?: string
  runId?: string
  /** The run summarizes the conversation instead of working on a task. */
  compacting?: boolean
  canSteer?: boolean
  queue?: QueuedPrompt[]
  requests: AgentRequest[]
  changes: AgentFileChange[]
  changesNote?: string
  error?: string
}
export interface AgentSendInput { sessionId: string; text: string; references: AgentReference[]; skill?: AgentSkill; replyLanguage?: import('./preferences').Locale; context?: import('./plugins').ProjectContext[] }
export type QueuedPrompt = Omit<AgentSendInput, 'sessionId'> & { id: string; automatic?: boolean }
export type FollowUp =
  | { action: 'steer' | 'queue'; runId: string; input: AgentSendInput }
  | { action: 'remove' | 'now'; sessionId: string; id: string; runId?: string }
export type Steer = (prompt: string, references: AgentReference[], id: string) => Promise<void>
/** The run is still going but no longer takes messages into its turn; the message waits for the next one. */
export class SteerClosedError extends Error {}
export type RetryStrategy = 'defaultModel' | 'resume' | 'fork'
export interface AgentRetry { sessionId: string; retryMessageId: string; strategy?: RetryStrategy }

// Only the locally bound thread can be recovered. Never trust a thread ID
// extracted from an imported transcript or from arbitrary tool output.
export function codexWriterConflict(session: AgentSession) {
  return session.provider === 'codex' && session.status === 'failed' && !!session.providerSessionId &&
    session.error?.trim() === `thread ${session.providerSessionId} already has an active writer`
}

export function unsupportedCodexModel(session: AgentSession) {
  if (session.provider !== 'codex' || session.status !== 'failed') return
  return session.error?.match(/The ['"`]([\w.-]+)['"`] model is not supported when using Codex with a ChatGPT account/i)?.[1]
}

// Only offer a direct retry when there is no evidence of work already performed.
export function retryableMessage(session: AgentSession) {
  const last = session.messages.at(-1)
  if ((unsupportedCodexModel(session) || codexWriterConflict(session)) && last?.role === 'user' && !last.steering && !session.changes.length && !session.changesNote) return last
}
export interface AgentSnapshot { approvalModes?: Record<string, ApprovalMode>
  /** Every conversation approves on its own, as an app setting kept across restarts. */
  autoApprove?: boolean
  sessions: AgentSession[]; installations: AgentInstallation[]; warning?: string }
export type AgentEvent = { type: 'session'; session: AgentSession; approvalMode?: ApprovalMode }

export const TOOL_IMAGE_NAME = /^[a-f0-9]{64}\.(?:png|jpg|gif|webp)$/
/** Base64 data, or a file the agent explicitly viewed. */
export type ToolImage = { data: string } | { path: string }
export interface ToolFiles { cwd?: string; paths?: string[]; command?: string }
/** Runtime events are provider-independent; only adapters understand CLI protocols. */
export interface AgentSink {
  /** Messages can join the running turn, until it calls again without a deliver. */
  onSteer?(deliver?: Steer): void
  sessionId(id: string): void
  model?(id: string): void
  /** The name the CLI gave the conversation. A name the user chose is kept. */
  title?(title: string): void
  message(id: string, text: string, delta?: boolean, ask?: AgentQuestion[]): void
  tool(id: string, title: string, text: string, state: 'running' | 'completed' | 'failed', files?: ToolFiles, images?: ToolImage[], step?: ToolStep): void
  activity(text: string, kind?: AgentSession['activityKind']): void
  usage?(update: import('./usage').UsageUpdate): void
  /** How full the context is right now. Told after every step. A CLI may start out with a larger limit
   * than the one it works with some seconds later, so only a `settled` report can raise it. */
  context?(use: import('./usage').ContextUse, settled?: boolean): void
  /** What tool results added to the context, by the ids given to `tool`. */
  cost?(tokens: Record<string, number>): void
  /** The conversation was summarized to make room. */
  compacted?(automatic: boolean): void
  /** News about the signed-in account that came with a turn. */
  account?(usage: import('./usage').AccountUsage): void
  request(request: Omit<AgentRequest, 'id'>): Promise<AgentAnswer>
}

/** How a referenced file appears in the text of a message: inline, where the user mentions it. */
export const mention = (file: Pick<AgentReference, 'name'>) => '@「' + file.name + '」'
const MENTION = /@「([^」\n]{1,255})」/g
export type MentionPart = { text: string; file?: AgentReference; from: number; to: number }
/** Split text into plain runs and mentions of the given references. Unknown names stay plain text. */
export function mentionParts(text: string, references: readonly AgentReference[]): MentionPart[] {
  const parts: MentionPart[] = []
  let at = 0
  for (const match of text.matchAll(MENTION)) {
    const file = references.find(r => r.name === match[1])
    if (!file) continue
    if (match.index > at) parts.push({ text: text.slice(at, match.index), from: at, to: match.index })
    parts.push({ text: match[0], file, from: match.index, to: match.index + match[0].length })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), from: at, to: text.length })
  return parts
}
/** References that the text mentions inline. */
export function mentioned(text: string, references: readonly AgentReference[]) {
  return new Set(mentionParts(text, references).flatMap(p => p.file ? [p.file.path] : []))
}

export const UNTITLED = '新的创作会话'
/** A title fit for one line: mentions read as their file name, all whitespace is one space. */
export function plainTitle(text: string, max = 36) {
  const plain = text.replace(MENTION, (_, name: string) => name.split('/').at(-1) ?? name).replace(/\s+/g, ' ').trim()
  return [...plain].slice(0, max).join('')
}
