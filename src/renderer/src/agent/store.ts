import { create } from 'zustand'
import { agentBusy, type AgentInstallation, type AgentProvider, type AgentReference, type AgentSession, type WorkspaceView } from '@core/agent'

const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback } catch { return fallback } }
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Keep working if browser storage is full. */ } }
interface Draft { text: string; references: AgentReference[] }
interface AgentUi {
  loaded: boolean
  sessions: AgentSession[]
  installations: AgentInstallation[]
  activeId: string | null
  view: WorkspaceView
  sidebarWidth: number
  drawer: boolean
  provider: AgentProvider
  pendingDirectory: string | null
  drafts: Record<string, Draft>
  sending: boolean
  error: string | null
  reviewing: boolean
  upsert(session: AgentSession): void
  setView(view: WorkspaceView): void
  setWidth(width: number): void
  setDrawer(open: boolean): void
  setProvider(provider: AgentProvider): void
  setDirectory(path: string | null): void
  select(id: string | null): void
  draft(text: string): void
  reference(file: AgentReference): void
  removeReference(path: string): void
  clearError(): void
  setReviewing(value: boolean): void
  refreshInstallations(): Promise<void>
  send(directory: string | null): Promise<void>
}
const storedView = read<WorkspaceView>('agent-view', 'split')
const storedProvider = read<AgentProvider>('agent-provider', 'codex')
export const useAgent = create<AgentUi>((set, get) => ({
  loaded: false, sessions: [], installations: [], activeId: read('agent-active', null),
  view: ['canvas', 'split', 'conversation'].includes(storedView) ? storedView : 'split',
  sidebarWidth: Math.min(560, Math.max(320, Number(read('agent-width', 380)) || 380)),
  drawer: false, provider: storedProvider === 'claude' ? 'claude' : 'codex', pendingDirectory: null,
  drafts: read('agent-drafts', {}), sending: false, error: null, reviewing: false,
  upsert: session => set(state => ({ sessions: [session, ...state.sessions.filter(s => s.id !== session.id)].sort((a, b) => b.updatedAt - a.updatedAt) })),
  setView: view => { save('agent-view', view); set({ view }) },
  setWidth: width => { save('agent-width', width); set({ sidebarWidth: width }) },
  setDrawer: drawer => set({ drawer }),
  setProvider: provider => { save('agent-provider', provider); set({ provider }) },
  setDirectory: pendingDirectory => set({ pendingDirectory }),
  select: activeId => { save('agent-active', activeId); set({ activeId, drawer: false, error: null, pendingDirectory: null }) },
  draft: text => { const key = get().activeId ?? 'new'; const drafts = { ...get().drafts, [key]: { text, references: get().drafts[key]?.references ?? [] } }; save('agent-drafts', drafts); set({ drafts }) },
  reference: file => {
    const key = get().activeId ?? 'new', draft = get().drafts[key] ?? { text: '', references: [] }
    if (draft.references.some(item => item.path === file.path)) return
    if (draft.references.length >= 24) { set({ error: '一次最多引用 24 个文件或文件夹' }); return }
    const drafts = { ...get().drafts, [key]: { ...draft, references: [...draft.references, file] } }
    save('agent-drafts', drafts); set({ drafts })
  },
  removeReference: path => {
    const key = get().activeId ?? 'new', draft = get().drafts[key] ?? { text: '', references: [] }
    const drafts = { ...get().drafts, [key]: { ...draft, references: draft.references.filter(file => file.path !== path) } }
    save('agent-drafts', drafts); set({ drafts })
  },
  clearError: () => set({ error: null }), setReviewing: reviewing => set({ reviewing }),
  refreshInstallations: async () => { try { set({ installations: await window.desktop.agent.detect(), error: null }) } catch (error) { set({ error: String(error) }) } },
  send: async directory => {
    if (get().sending) return
    const key = get().activeId ?? 'new', draft = get().drafts[key]
    if (!draft?.text.trim()) return
    let session = get().sessions.find(session => session.id === get().activeId)
    if (session && agentBusy(session.status)) return
    if (!session && !directory) { set({ error: '请先打开一个文件夹，作为 Agent 的工作目录' }); return }
    set({ sending: true, error: null })
    try {
      if (!session) {
        session = await window.desktop.agent.create(get().provider, directory!)
        get().upsert(session)
        const drafts = { ...get().drafts, [session.id]: draft }
        delete drafts.new
        save('agent-drafts', drafts); save('agent-active', session.id)
        set({ activeId: session.id, drafts, pendingDirectory: null })
      }
      const updated = await window.desktop.agent.send({ sessionId: session.id, text: draft.text, references: draft.references })
      get().upsert(updated)
      const drafts = { ...get().drafts, [session.id]: { text: '', references: draft.references } }
      save('agent-drafts', drafts); set({ drafts })
    } catch (error) { set({ error: error instanceof Error ? error.message : String(error) }) }
    finally { set({ sending: false }) }
  },
}))

export function connectAgentStore(onCompleted: (session: AgentSession) => void) {
  let alive = true, hydrating = true
  const buffered = new Map<string, AgentSession>()
  const unsubscribe = window.desktop.agent.onEvent(event => {
    if (hydrating) buffered.set(event.session.id, event.session)
    const previous = useAgent.getState().sessions.find(session => session.id === event.session.id)
    useAgent.getState().upsert(event.session)
    if (previous && agentBusy(previous.status) && !agentBusy(event.session.status)) onCompleted(event.session)
  })
  void window.desktop.agent.snapshot().then(snapshot => {
    if (!alive) return
    const sessions = new Map(snapshot.sessions.map(session => [session.id, session]))
    for (const [id, session] of buffered) sessions.set(id, session)
    hydrating = false
    useAgent.setState({ loaded: true, sessions: [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt), installations: snapshot.installations, error: snapshot.warning ?? null, activeId: sessions.has(useAgent.getState().activeId ?? '') ? useAgent.getState().activeId : null })
  }).catch(error => { if (alive) useAgent.setState({ loaded: true, error: '无法连接 Agent 服务：' + String(error) }) })
  return () => { alive = false; unsubscribe() }
}
