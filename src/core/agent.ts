export type AgentProvider = 'codex' | 'claude'
export type WorkspaceView = 'canvas' | 'split' | 'conversation'
export type AgentStatus = 'idle' | 'starting' | 'running' | 'waiting' | 'completed' | 'stopped' | 'failed'
export const agentBusy = (status: AgentStatus) => ['starting', 'running', 'waiting'].includes(status)
export const AGENT_LABELS: Record<AgentProvider, string> = { codex: 'Codex', claude: 'Claude Code' }

export interface AgentInstallation {
  provider: AgentProvider
  available: boolean
  executable?: string
  version?: string
  error?: string
}
export interface AgentReference { path: string; name: string; kind: 'file' | 'dir' }
export interface AgentMessage {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'notice'
  text: string
  at: number
  references?: AgentReference[]
  title?: string
  state?: 'running' | 'completed' | 'failed'
}
export interface AgentFileChange { path: string; name: string; kind: 'added' | 'modified' | 'deleted' }
export interface AgentQuestion { id: string; question: string; options?: string[]; secret?: boolean; multiple?: boolean }
export interface AgentRequest {
  id: string
  kind: 'approval' | 'question'
  title: string
  detail: string
  questions?: AgentQuestion[]
}
export interface AgentAnswer { approved: boolean; answers?: Record<string, string[]> }
export interface AgentSession {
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
export interface AgentSendInput { sessionId: string; text: string; references: AgentReference[] }
export interface AgentSnapshot { sessions: AgentSession[]; installations: AgentInstallation[]; warning?: string }
export type AgentEvent = { type: 'session'; session: AgentSession }

/** Runtime events are provider-independent; only adapters understand CLI protocols. */
export interface AgentSink {
  sessionId(id: string): void
  message(id: string, text: string, delta?: boolean): void
  tool(id: string, title: string, text: string, state: 'running' | 'completed' | 'failed'): void
  activity(text: string): void
  request(request: Omit<AgentRequest, 'id'>): Promise<AgentAnswer>
}
