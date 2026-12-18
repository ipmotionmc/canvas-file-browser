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
export interface AgentReference { path: string; name: string; kind: 'file' | 'dir' }
/** Snapshot the selected instructions for this turn, including retries after a skill edit. */
export interface AgentSkill { title: string; instructions: string }
export interface BrowserStep {
  kind: import('./douyin').CaptureRequest['kind'] | 'open'
  file?: AgentReference
}
export interface AgentMessage {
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
}
export interface AgentFileChange { path: string; name: string; kind: 'added' | 'modified' | 'deleted' }
export interface AgentQuestion { id: string; question: string; options?: string[]; secret?: boolean; multiple?: boolean }
export type ApprovalMode = 'ask' | 'turn' | 'session'
export interface AgentRequest {
  id: string
  kind: 'approval' | 'question'
  title: string
  detail: string
  autoEligible?: boolean
  turnApproval?: 'command' | 'files'
  cancelOnDeny?: boolean
  questions?: AgentQuestion[]
}
export interface AgentAnswer { approved: boolean; allowForTurn?: boolean; answers?: Record<string, string[]> }
export interface AgentSession {
  projectRoot?: string
  id: string
  title: string
  provider: AgentProvider
  cwd: string
  providerSessionId?: string
  mediaToolsVersion?: number
  createdAt: number
  updatedAt: number
  status: AgentStatus
  activity: string
  messages: AgentMessage[]
  requests: AgentRequest[]
  changes: AgentFileChange[]
  changesNote?: string
  error?: string
}
export interface AgentSendInput { sessionId: string; text: string; references: AgentReference[]; skill?: AgentSkill; replyLanguage?: import('./preferences').Locale }
export interface AgentModelRetry { sessionId: string; retryMessageId: string }

export function unsupportedCodexModel(session: AgentSession) {
  if (session.provider !== 'codex' || session.status !== 'failed') return
  return session.error?.match(/The ['"`]([\w.-]+)['"`] model is not supported when using Codex with a ChatGPT account/i)?.[1]
}

// Only offer a direct retry when there is no evidence of work already performed.
export function retryableModelMessage(session: AgentSession) {
  const last = session.messages.at(-1)
  if (unsupportedCodexModel(session) && last?.role === 'user' && !session.changes.length && !session.changesNote) return last
}
export interface AgentSnapshot { approvalModes?: Record<string, ApprovalMode>; sessions: AgentSession[]; installations: AgentInstallation[]; warning?: string }
export type AgentEvent = { type: 'session'; session: AgentSession; approvalMode?: ApprovalMode }

export interface ToolFiles { cwd?: string; paths?: string[]; command?: string }
/** Runtime events are provider-independent; only adapters understand CLI protocols. */
export interface AgentSink {
  sessionId(id: string): void
  message(id: string, text: string, delta?: boolean): void
  tool(id: string, title: string, text: string, state: 'running' | 'completed' | 'failed', files?: ToolFiles): void
  activity(text: string): void
  request(request: Omit<AgentRequest, 'id'>): Promise<AgentAnswer>
}
