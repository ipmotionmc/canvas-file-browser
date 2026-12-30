import { usePreferences } from '../preferences/store'
import { mergeReferences } from './draftReferences'
import { recentFolders, sessionProject } from '../workbench/sessionProjects'
import { useUi } from '../ui/store'
import { phone } from '../sources/runtime'
import { create } from 'zustand'
import { latestUpdates } from './latestUpdates'
import { agentBusy, findModel, type AgentModel, type RetryStrategy, type ApprovalMode, type AgentInstallation, type AgentProvider, type AgentReference, type AgentSendInput, type AgentSession, type AgentEvent, type WorkspaceView } from '@core/agent'

const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback } catch { return fallback } }
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Keep working if browser storage is full. */ } }
type Draft = Omit<AgentSendInput, 'sessionId'>
interface AgentUi {
  loaded: boolean
  sessions: AgentSession[]
  installations: AgentInstallation[]
  approvalModes: Record<string, ApprovalMode>
  newApproval: ApprovalMode
  /** The app setting that approves in every conversation. */
  autoApprove: boolean
  models: Partial<Record<AgentProvider, AgentModel[]>>
  modelErrors: Partial<Record<AgentProvider, string>>
  newModels: Partial<Record<AgentProvider, string>>
  /** Thinking level for new conversations, per CLI. */
  newEfforts: Partial<Record<AgentProvider, string>>
  activeId: string | null
  /** The conversation of the project that comes back once the one beside a plugin is put away. */
  back?: string | null
  projectRoot: string | null
  view: WorkspaceView
  sidebarWidth: number
  provider: AgentProvider
  pendingDirectory: string | null
  drafts: Record<string, Draft>
  sending: boolean
  error: string | null
  upsert(session: AgentSession): void
  setView(view: WorkspaceView): void
  setWidth(width: number): void
  setProvider(provider: AgentProvider): void
  setDirectory(path: string | null): void
  select(id: string | null): void
  draft(text: string): void
  restoreDraft(sessionId: string, draft: Draft): void
  /** Starts a new conversation with the same CLI and folder, with this in its composer to read and send. */
  startFrom(session: AgentSession, draft: Draft): void
  setSkill(skill?: Draft['skill']): void
  reference(file: AgentReference | AgentReference[], cwd?: string): string | undefined
  removeReference(path: string): void
  clearError(): void
  refreshInstallations(provider: AgentProvider): Promise<void>
  loadModels(provider: AgentProvider, refresh?: boolean): Promise<void>
  setModel(id: string): Promise<void>
  setEffort(effort: string | null): Promise<void>
  retryTask(sessionId: string, retryMessageId: string, strategy: RetryStrategy): Promise<void>
  send(directory: string | null, queue?: boolean): Promise<void>
}
export function draftKey(state: Pick<AgentUi, 'activeId' | 'projectRoot'>) {
  return state.activeId ?? (state.projectRoot ? 'new:' + state.projectRoot : 'new')
}

// The remembered choice for new conversations, unless this CLI no longer offers it.
export function newModel({ models, newModels }: Pick<AgentUi, 'models' | 'newModels'>, provider: AgentProvider) {
  const id = newModels[provider], list = models[provider]
  return id && (!list || findModel(list, id)) ? id : undefined
}

// The remembered level for new conversations, while the chosen model still takes it.
export function newEffort(state: Pick<AgentUi, 'models' | 'newModels' | 'newEfforts'>, provider: AgentProvider) {
  const effort = state.newEfforts[provider], id = newModel(state, provider), list = state.models[provider]
  const model = id ? findModel(list, id) : list?.find(m => m.isDefault)
  return effort && (!list || model?.efforts?.includes(effort)) ? effort : undefined
}

function activateProject(path: string | null, initial = false) {
  const state = useAgent.getState()
  if (!initial && state.projectRoot === path) return
  const project = state.sessions.filter(s => s.projectRoot === path)
  const last = read<string | null | undefined>('agent-active:' + path, undefined)
  const fallback = read<string | null>('agent-active', null)
  // A phone goes on reading what it reads when the computer opens another project.
  const reading = phone && !initial && state.view === 'conversation' && state.sessions.some(s => s.id === state.activeId)
  const activeId = reading ? state.activeId : last === '' ? null : (project.find(s => s.id === (last ?? fallback)) ?? project[0])?.id ?? null
  let drafts = state.drafts
  if (path && drafts.new && !drafts['new:' + path]) {
    drafts = { ...drafts, ['new:' + path]: drafts.new }
    delete drafts.new
    save('agent-drafts', drafts)
  }
  useAgent.setState({ projectRoot: path, activeId, back: undefined, drafts, newApproval: 'ask', pendingDirectory: null, error: initial ? state.error : null })
}

const storedView = read<WorkspaceView | 'canvas'>('agent-view', 'split')
const storedProvider = read<AgentProvider>('agent-provider', 'codex')
export const useAgent = create<AgentUi>((set, get) => ({
  models: {}, modelErrors: {}, newModels: read('agent-models', {}), newEfforts: read('agent-efforts', {}),
  approvalModes: {}, newApproval: 'ask', autoApprove: false, loaded: false, sessions: [], installations: [], activeId: null, projectRoot: null,
  view: phone && !localStorage.getItem('agent-view') ? 'conversation' : storedView === 'canvas' || storedView === 'workspace' ? 'workspace' : storedView === 'conversation' ? 'conversation' : 'split',
  sidebarWidth: Math.min(560, Math.max(320, Number(read('agent-width', 425)) || 380)),
  provider: storedProvider === 'claude' ? 'claude' : 'codex', pendingDirectory: null,
  drafts: read('agent-drafts', {}), sending: false, error: null,
  upsert: session => { updates?.drop(session.id); set(state => {
    const previous = state.sessions.find(s => s.id === session.id)
    const projectRoot = session.projectRoot ?? previous?.projectRoot ?? sessionProject(session, recentFolders())
    return { sessions: [{ ...session, projectRoot }, ...state.sessions.filter(s => s.id !== session.id)].sort((a,b) => b.updatedAt - a.updatedAt) }
  }) },
  setView: view => { save('agent-view', view); set({ view }) },
  setWidth: width => { save('agent-width', width); set({ sidebarWidth: width }) },
  setProvider: provider => { save('agent-provider', provider); set({ provider, newApproval: 'ask' }) },
  setDirectory: pendingDirectory => set({ pendingDirectory, newApproval: 'ask' }),
  select: activeId => {
    const { sessions, projectRoot, activeId: now, back } = get()
    const chosen = sessions.find(s => s.id === activeId), own = chosen?.projectRoot === projectRoot
    // A phone also reads conversations of other projects. Going on with one means opening its project first.
    if (activeId && !own && !chosen?.plugin && !(phone && chosen)) return
    if (!activeId || own) save('agent-active:' + projectRoot, activeId ?? '')
    set({ activeId, back: chosen?.plugin && !own ? back === undefined ? now : back : undefined, error: null, pendingDirectory: null, newApproval: 'ask' })
  },
  restoreDraft: (id, draft) => {
    const current = get().drafts[id]
    const drafts = { ...get().drafts, [id]: {
      ...draft, text: [draft.text, current?.text].filter(Boolean).join('\n'),
      skill: current?.skill ?? draft.skill,
      references: mergeReferences(draft.references, current?.references ?? []).references ?? draft.references,
    } }
    save('agent-drafts', drafts)
    set({ drafts })
  },
  draft: text => {
    const key = draftKey(get()), current = get().drafts[key] ?? { references: [] }
    const drafts = { ...get().drafts, [key]: { ...current, text } }
    save('agent-drafts', drafts); set({ drafts })
  },
  startFrom: (session, draft) => {
    const { projectRoot, setProvider, select, setDirectory, restoreDraft } = get()
    if (session.projectRoot !== projectRoot) return
    setProvider(session.provider)
    select(null)
    setDirectory(session.cwd === projectRoot ? null : session.cwd)
    const key = draftKey(get())
    // Coming back to the button must not write it twice.
    if (!get().drafts[key]?.text.includes(draft.text)) restoreDraft(key, draft)
  },
  setSkill: skill => {
    const key = draftKey(get()), current = get().drafts[key] ?? { text: '', references: [] }
    const drafts = { ...get().drafts, [key]: { ...current, skill } }
    save('agent-drafts', drafts); set({ drafts })
  },
  reference: (file, cwd) => {
    const key = draftKey(get()), draft = get().drafts[key] ?? { text: '', references: [] }
    const result = mergeReferences(draft.references, Array.isArray(file) ? file : [file], cwd)
    if (!result.references) {
      if (!cwd) set({ error: result.error })
      return result.error
    }
    if (result.references.length === draft.references.length) return
    const drafts = { ...get().drafts, [key]: { ...draft, references: result.references } }
    save('agent-drafts', drafts); set({ drafts })
  },
  removeReference: path => {
    const key = draftKey(get()), draft = get().drafts[key] ?? { text: '', references: [] }
    const drafts = { ...get().drafts, [key]: { ...draft, references: draft.references.filter(file => file.path !== path) } }
    save('agent-drafts', drafts); set({ drafts })
  },
  clearError: () => set({ error: null }),
  refreshInstallations: async provider => {
    try {
      set({ installations: await window.desktop.agent.detect(provider), error: null })
      if (get().installations.some(i => i.provider === provider && i.available)) void get().loadModels(provider, true)
    } catch (error) { set({ error: String(error) }) }
  },
  loadModels: async (provider, refresh) => {
    try {
      const models = await window.desktop.agent.models(provider, refresh)
      set(s => ({ models: { ...s.models, [provider]: models }, modelErrors: { ...s.modelErrors, [provider]: undefined } }))
    } catch (error) { set(s => ({ modelErrors: { ...s.modelErrors, [provider]: String(error) } })) }
  },
  setModel: async id => {
    const { activeId, provider, models } = get()
    if (activeId) {
      try { await window.desktop.agent.setModel(activeId, id) } catch (error) { set({ error: String(error) }) }
      return
    }
    // Choosing the default keeps following the CLI when its default changes.
    const newModels = { ...get().newModels, [provider]: models[provider]?.find(m => m.id === id)?.isDefault ? undefined : id }
    save('agent-models', newModels)
    set({ newModels })
  },
  setEffort: async effort => {
    const { activeId, provider } = get()
    if (activeId) {
      try { await window.desktop.agent.setEffort(activeId, effort) } catch (error) { set({ error: String(error) }) }
      return
    }
    const newEfforts = { ...get().newEfforts, [provider]: effort ?? undefined }
    save('agent-efforts', newEfforts)
    set({ newEfforts })
  },
  retryTask: async (sessionId, retryMessageId, strategy) => {
    if (get().sending || get().activeId !== sessionId) return
    set({ sending: true, error: null })
    try {
      set({ installations: await window.desktop.agent.detect() })
      if (get().activeId !== sessionId) return
      get().upsert(await window.desktop.agent.send({ sessionId, retryMessageId, strategy }))
    } catch (error) { set({ error: error instanceof Error ? error.message : String(error) }) }
    finally { set({ sending: false }) }
  },
  send: async (directory, queue = false) => {
    if (get().sending) return
    const key = draftKey(get()), draft = get().drafts[key], owner = get().projectRoot
    if (!draft?.text.trim()) return
    let session = get().sessions.find(session => session.id === get().activeId)
    if (queue && !session?.runId) return
    if (!session && !directory) { set({ error: '请先打开一个文件夹，作为 Agent 的工作目录' }); return }
    set({ sending: true, error: null })
    try {
      if (!session) {
        const mode = get().newApproval
        session = await window.desktop.agent.create(get().provider, directory!, newModel(get(), get().provider), newEffort(get(), get().provider))
        if (mode !== 'ask' && draftKey(get()) === key && get().newApproval === mode)
          await window.desktop.agent.setApprovalMode(session.id, mode)
        get().upsert(session)
        const drafts = { ...get().drafts, [session.id]: draft }
        if (drafts[key] === draft) delete drafts[key]
        save('agent-drafts', drafts)
        set({ drafts })
        if (get().projectRoot === owner && draftKey(get()) === key) get().select(session.id)
      }
      const { replyLanguage } = usePreferences.getState().settings
      const input = {
        sessionId: session.id, text: draft.text, references: draft.references, skill: draft.skill,
        replyLanguage: replyLanguage === 'auto' ? undefined : replyLanguage,
      }
      if (session.runId) {
        await window.desktop.agent.followUp({ action: queue ? 'queue' : 'steer', runId: session.runId, input })
      } else get().upsert(await window.desktop.agent.send(input))
      if (get().drafts[session.id] !== draft) return
      const drafts = { ...get().drafts, [session.id]: { text: '', references: [] } }
      save('agent-drafts', drafts); set({ drafts })
    } catch (error) { set({ error: error instanceof Error ? error.message : String(error) }) }
    finally { set({ sending: false }) }
  },
}))

/** Puts away the conversation that writes a plugin. The one of the project is there again. */
export function leaveWorkshop() {
  const { back, select } = useAgent.getState()
  if (back !== undefined) select(back)
}

/** Phones read a conversation when it is opened, instead of all of them at the start. */
export const readConversation = (id: string) => (window.desktop.agent as { open?(id: string): Promise<void> }).open?.(id)

let updates: ReturnType<typeof latestUpdates<AgentEvent>> | undefined
export function connectAgentStore(onCompleted: (session: AgentSession) => void) {
  let alive = true, hydrating = true
  const stopProject = useUi.subscribe((next, prior) => {
    if (next.root?.path !== prior.root?.path) activateProject(next.root?.path ?? null)
  })
  activateProject(useUi.getState().root?.path ?? null)
  const buffered = new Map<string, AgentSession>()
  const bufferedModes: Record<string, ApprovalMode> = {}
  const take = (event: AgentEvent) => {
    if (!alive) return
    const mode = event.approvalMode ?? 'ask'
    if (hydrating) bufferedModes[event.session.id] = mode
    const modes = useAgent.getState().approvalModes
    if ((modes[event.session.id] ?? 'ask') !== mode)
      useAgent.setState({ approvalModes: { ...modes, [event.session.id]: mode } })
    if (hydrating) buffered.set(event.session.id, event.session)
    const previous = useAgent.getState().sessions.find(session => session.id === event.session.id)
    useAgent.getState().upsert(event.session)
    if (previous && agentBusy(previous.status) && !agentBusy(event.session.status) && !previous.compacting) onCompleted(event.session)
  }
  updates = latestUpdates({
    key: event => event.session.id, apply: take,
    // Nothing may hide that a turn began or ended.
    urgent: event => hydrating || useAgent.getState().sessions.find(session => session.id === event.session.id)?.status !== event.session.status,
  })
  const unsubscribe = window.desktop.agent.onEvent(updates.push)
  void window.desktop.agent.snapshot().then(snapshot => {
    if (!alive) return
    const sessions = new Map(snapshot.sessions.map(session => [session.id, session]))
    for (const [id, session] of buffered) sessions.set(id, session)
    hydrating = false
    const roots = [...recentFolders(), ...Array.from(sessions.values(), s => s.projectRoot).filter((p): p is string => !!p)]
    const path = useUi.getState().root?.path
    if (path) roots.push(path)
    const restored = Array.from(sessions.values(), session => ({ ...session, projectRoot: sessionProject(session, roots) }))
    useAgent.setState({ approvalModes: { ...snapshot.approvalModes, ...bufferedModes }, autoApprove: snapshot.autoApprove === true, loaded: true, sessions: restored.sort((a,b) => b.updatedAt - a.updatedAt), installations: snapshot.installations, error: snapshot.warning ?? null })
    activateProject(path ?? null, true)
  }).catch(error => { if (alive) useAgent.setState({ loaded: true, error: '无法连接 Agent 服务：' + String(error) }) })
  return () => { alive = false; stopProject(); unsubscribe() }
}
