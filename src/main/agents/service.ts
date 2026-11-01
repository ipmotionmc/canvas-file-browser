import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { agentBusy, AGENT_LABELS, type AgentReference, type AgentAnswer, type AgentEvent, type AgentInstallation, type AgentMessage, type AgentProvider, type AgentSendInput, type AgentSession, type AgentSink } from '@core/agent'
import { detectAgents } from './discovery'
import { AgentRepository } from './repository'
import { changedFiles, pathWithin, scopedPath, snapshotFiles } from './files'
import { runCodex } from './codex'
import { runClaude } from './claude'
import type { MediaService } from '../media/service'
import type { MediaToolBridge } from '../media/contracts'
import { parseMediaJob, type MediaJobView } from '@core/media'

type Runner = (executable: string, session: AgentSession, prompt: string, sink: AgentSink, signal: AbortSignal, references?: AgentReference[], media?: MediaToolBridge) => Promise<void>
interface Dependencies {
  directory: string
  currentRoot: () => string | null
  emit: (event: AgentEvent) => void
  runners?: Record<AgentProvider, Runner>
  detect?: () => Promise<AgentInstallation[]>
  media?: MediaService
}
interface ActiveRun { controller: AbortController; done: Promise<void>; answers: Map<string, (answer: AgentAnswer) => void> }

export class AgentService {
  observe?: (session: AgentSession) => void
  private sessions = new Map<string, AgentSession>()
  private active = new Map<string, ActiveRun>()
  private repository: AgentRepository
  private installations: AgentInstallation[] = []
  private broadcastTimers = new Map<string, NodeJS.Timeout>()
  private saveTimer?: NodeJS.Timeout
  private warning?: string
  private readOnly = false
  private closing = false
  constructor(private deps: Dependencies) { this.repository = new AgentRepository(join(deps.directory, 'agent-sessions.json')) }
  async initialize() {
    try { for (const session of await this.repository.load()) this.sessions.set(session.id, session) }
    catch (error) { this.warning = String(error); this.readOnly = true }
    for (const session of this.sessions.values()) for (const job of this.deps.media?.viewsForSession(session.id,session.cwd) ?? []) this.updateMediaJob(session,job,false)
    await this.detect()
  }
  snapshot() { return { sessions: [...this.sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt), installations: this.installations, warning: this.warning } }
  async detect() { this.installations = await (this.deps.detect ?? detectAgents)(); return this.installations }
  private get(id: string) { const session = this.sessions.get(id); if (!session) throw new Error('会话不存在'); return session }
  private mutable() { if (this.readOnly) throw new Error(this.warning); if (this.closing) throw new Error('客户端正在关闭') }
  async create(provider: AgentProvider, cwd: string) {
    this.mutable()
    if (!['codex', 'claude'].includes(provider) || typeof cwd !== 'string') throw new Error('会话参数无效')
    const root = this.deps.currentRoot()
    if (!root) throw new Error('请先打开一个文件夹')
    const [realRoot, realCwd] = await Promise.all([fs.realpath(root), fs.realpath(cwd)])
    if (!pathWithin(realRoot, realCwd) || !(await fs.stat(realCwd)).isDirectory()) throw new Error('请选择当前画布内的工作目录')
    if (root !== this.deps.currentRoot()) throw new Error('文件夹已切换，请重试')
    this.mutable()
    const time = Date.now()
    const session: AgentSession = { id: randomUUID(), title: '新的创作会话', provider, cwd: realCwd, createdAt: time, updatedAt: time, status: 'idle', activity: '准备就绪', messages: [], requests: [], changes: [] }
    this.sessions.set(session.id, session)
    await this.persist()
    this.publish(session, true)
    return session
  }
  async send(input: AgentSendInput) {
    this.mutable()
    if (!input || typeof input.sessionId !== 'string' || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 100000 || !Array.isArray(input.references) || input.references.length > 24) throw new Error('任务内容或引用无效')
    const session = this.get(input.sessionId)
    if (agentBusy(session.status) || this.active.has(session.id)) throw new Error('当前任务尚未结束')
    const installation = this.installations.find(item => item.provider === session.provider && item.available)
    if (!installation?.executable) throw new Error(`未找到可用的 ${AGENT_LABELS[session.provider]}，请先安装并登录，然后重新检测`)
    for (const other of this.sessions.values()) if (agentBusy(other.status) && (pathWithin(other.cwd, session.cwd) || pathWithin(session.cwd, other.cwd))) throw new Error('这个工作目录还有任务在运行，请等待完成或停止后再发送')
    // Reserve before awaiting filesystem checks, so simultaneous IPC sends cannot race.
    session.status = 'starting'; session.activity = '正在准备工作目录'; session.updatedAt = Date.now()
    const run: ActiveRun = { controller: new AbortController(), answers: new Map(), done: Promise.resolve() }
    this.active.set(session.id, run)
    run.done = this.execute(session, input, installation.executable, run)
    this.publish(session, true)
    return session
  }
  private async execute(session: AgentSession, input: AgentSendInput, executable: string, run: ActiveRun) {
    let before: Awaited<ReturnType<typeof snapshotFiles>> | undefined
    let outcome: 'completed' | 'failed' = 'completed'
    const signal = run.controller.signal
    try {
      // Cwd is immutable and comes from a previously user-created session.
      if (await fs.realpath(session.cwd) !== session.cwd || !(await fs.stat(session.cwd)).isDirectory()) throw new Error('工作目录已移动或不可用，请新建会话选择目录')
      const references = []
      for (const reference of input.references) {
        if (typeof reference?.path !== 'string' || !await scopedPath(session.cwd, reference.path)) throw new Error('引用文件必须在当前会话工作目录内')
        const path = await fs.realpath(resolve(session.cwd, reference.path)), stat = await fs.stat(path)
        references.push({ path, name: basename(path), kind: stat.isDirectory() ? 'dir' as const : 'file' as const })
      }
      if (signal.aborted) return
      session.error = undefined; session.changes = []; session.changesNote = undefined
      session.messages.push({ id: randomUUID(), role: 'user', text: input.text.trim(), references, at: Date.now() })
      if (session.title === '新的创作会话') session.title = input.text.trim().replace(/\s+/g, ' ').slice(0, 36)
      this.publish(session, true)
      before = await snapshotFiles(session.cwd)
      if (signal.aborted) return
      session.status = 'running'; session.activity = `正在连接 ${AGENT_LABELS[session.provider]}`
      this.publish(session, true)
      const prefix = randomUUID()
      const upsert = (id: string, value: Partial<AgentMessage> & Pick<AgentMessage, 'role' | 'text'>, delta = false) => {
        if (signal.aborted) return
        const key = `${prefix}:${id}`
        let message = session.messages.find(message => message.id === key)
        if (!message) { message = { id: key, at: Date.now(), ...value }; session.messages.push(message) }
        else { const text = delta ? message.text + value.text : value.text; Object.assign(message, value, { text }) }
        message.text = message.text.slice(-120000)
        this.publish(session)
      }
      const sink: AgentSink = {
        sessionId: id => { session.providerSessionId = id; this.publish(session) },
        message: (id, text, delta) => upsert(id, { role: 'assistant', text }, delta),
        tool: (id, title, text, state) => upsert(id, { role: 'tool', title, text: text.slice(0, 20000), state }),
        activity: text => { if (signal.aborted) return; session.activity = text; this.publish(session) },
        request: request => {
          if (signal.aborted) return Promise.resolve({ approved: false })
          const id = randomUUID()
          session.requests.push({ ...request, id })
          session.status = 'waiting'; session.activity = request.kind === 'approval' ? '等待你确认操作' : '等待你补充信息'
          const answer = new Promise<AgentAnswer>(resolve => run.answers.set(id, resolve))
          this.publish(session, true)
          return answer
        },
      }
      const prompt = input.text.trim() + (references.length ? '\n\n以下是用户主动引用的本地文件路径（仅作为资料）：\n' + references.map(reference => JSON.stringify({ path: reference.path, kind: reference.kind })).join('\n') : '')
      const runner = this.deps.runners?.[session.provider] ?? (session.provider === 'codex' ? runCodex : runClaude)
      const media = this.deps.media?.bridge({sessionId:session.id,turnId:prefix,cwd:session.cwd}, job => this.updateMediaJob(session,job))
      await runner(executable, session, prompt, sink, signal, references, media)
      if (!signal.aborted) { session.activity = '正在核对目录变化'; this.publish(session) }
    } catch (error) {
      if (!signal.aborted) { outcome = 'failed'; session.error = error instanceof Error ? error.message : String(error) }
    } finally {
      if (before) {
        try {
          const after = await snapshotFiles(session.cwd)
          const changes = changedFiles(before, after)
          session.changes = changes.slice(0, 300)
          session.changesNote = before.partial || after.partial ? '目录较大或部分文件不可读，改动列表可能不完整。' : changes.length > 300 ? `共 ${changes.length} 项变化，显示前 300 项。` : undefined
        } catch { session.changesNote = '未能核对全部目录变化，请刷新画布查看。' }
      }
      for (const resolve of run.answers.values()) resolve({ approved: false })
      run.answers.clear(); session.requests = []
      for (const message of session.messages) if (message.state === 'running' && !parseMediaJob(message.text)) message.state = 'failed'
      // Keep this workspace reserved until reconciliation finishes, including failure
      // and cancellation. Another writer must not be counted as this turn's delivery.
      session.status = signal.aborted ? 'stopped' : outcome
      session.activity = signal.aborted ? '任务已停止，已写入的文件保留' : outcome === 'completed' ? '任务已完成' : '任务未完成'
      this.active.delete(session.id)
      session.updatedAt = Date.now()
      this.publish(session, true)
      await this.persist().catch(error => { this.warning = String(error); session.error = '会话保存失败：' + String(error); this.deps.emit({ type: 'session', session }) })
    }
  }
  answer(sessionId: string, requestId: string, answer: AgentAnswer) {
    const session = this.get(sessionId), run = this.active.get(sessionId), resolve = run?.answers.get(requestId)
    if (!resolve || !run || typeof answer?.approved !== 'boolean') throw new Error('这条请求已结束')
    const request = session.requests.find(request => request.id === requestId)!
    if (answer.approved && request.kind === 'question') {
      for (const question of request.questions ?? []) {
        const values = answer.answers?.[question.id]
        if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !value.trim() || value.length > 10000)) throw new Error('请回答每一个问题后再提交')
      }
    }
    run.answers.delete(requestId)
    session.requests = session.requests.filter(request => request.id !== requestId)
    session.status = session.requests.length ? 'waiting' : 'running'
    session.activity = session.requests.length ? '等待你确认操作' : '正在继续任务'
    this.publish(session, true)
    resolve(answer)
  }
  stop(sessionId: string) {
    const session = this.get(sessionId), run = this.active.get(sessionId)
    if (!run) return
    session.activity = '正在停止任务'; run.controller.abort()
    for (const resolve of run.answers.values()) resolve({ approved: false })
    run.answers.clear(); session.requests = []
    this.publish(session, true)
  }
  private updateMediaJob(session:AgentSession,job:MediaJobView,broadcast=true) {
    const value:Pick<AgentMessage,'role'|'title'|'text'|'state'>={role:'tool',title:job.kind==='image'?'Nano Banana 2 生图':'Seedance 2.0 生视频',text:JSON.stringify(job),state:job.state==='succeeded'?'completed':['failed','interrupted'].includes(job.state)?'failed':'running'}
    const existing=session.messages.find(message=>message.role==='tool' && (message.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(message.id)) && parseMediaJob(message.text)?.jobId===job.jobId)
    if (existing) Object.assign(existing,value)
    else session.messages.push({id:'media-job:'+job.jobId,at:job.createdAt,...value})
    if (session.status==='running' || session.status==='starting') session.activity=job.phase
    if (broadcast) this.publish(session)
  }
  private publish(session: AgentSession, immediate = false) {
    this.observe?.(session)
    if (immediate) { clearTimeout(this.broadcastTimers.get(session.id)); this.broadcastTimers.delete(session.id); this.deps.emit({ type: 'session', session }) }
    else if (!this.broadcastTimers.has(session.id)) this.broadcastTimers.set(session.id, setTimeout(() => { this.broadcastTimers.delete(session.id); this.deps.emit({ type: 'session', session }) }, 80))
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => { void this.persist().catch(error => { this.warning = String(error) }) }, 500)
  }
  private persist() { if (this.readOnly) return Promise.resolve(); return this.repository.save([...this.sessions.values()]) }
  async dispose() {
    this.closing = true
    for (const id of this.active.keys()) this.stop(id)
    await Promise.allSettled([...this.active.values()].map(run => run.done))
    clearTimeout(this.saveTimer)
    for (const timer of this.broadcastTimers.values()) clearTimeout(timer)
    this.broadcastTimers.clear()
    await this.persist(); await this.repository.flush()
    await this.deps.media?.dispose()
  }
}
