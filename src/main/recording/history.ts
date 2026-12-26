import { WorkingSet } from './workingSet'
import { basename, join } from 'node:path'
import { agentBusy, type AgentSession } from '@core/agent'
import { jobActive } from '@core/media'
import type { CanvasScene } from '@core/canvasScene'
import type { GenerationFact } from '@core/replay/generation'
import type { DirectoryChange } from '@core/types'
import { pathWithin } from '../pathWithin'
import { RecordingService } from './service'
import { parseReplay, type TimeSegment } from '@core/operations'
import { exportFolder } from './export'
import { ReplayJournal } from './journal'

interface Take {
  ready: Promise<RecordingService>
  sessions: Set<string>
  running: Set<string>
  jobs: Set<string>
  streams: Map<string, AgentSession>
  files: Set<string>
  batch?: ReturnType<typeof setTimeout>
  save?: ReturnType<typeof setTimeout>
  idle?: ReturnType<typeof setTimeout>
  videos: Map<string, ReturnType<typeof setTimeout>>
}

/** Saves a project's history only while the user is recording it, so ordinary work leaves no copies of its media behind.
 * Within a recording, an episode's lifetime is independent of tabs, focus and CLI threads. */
export class ProjectHistoryService {
  private active = new Map<string, Take>()
  private errors = new Map<string, string>()
  private owners = new Map<string, string>()
  private closed = false
  private sealing = new Map<string, number>()
  constructor(
    private journal: ReplayJournal,
    private activeChanged: () => void = () => {},
    /** Whether the user is recording this project now. */
    private recording: (root: string) => boolean = () => true
  ) {}
  observing(root: string) {
    return this.active.has(root)
  }
  private start(root: string, title: string, edited: string[] = []) {
    if (this.closed) return
    const open = this.active.get(root)
    if (open) return open
    if (!this.recording(root)) return
    try {
      if (!this.journal.enabled(root)) return
    } catch (error) {
      this.errors.set(root, String(error))
      return
    }
    const capture = new RecordingService('', undefined, this.journal.open(root, title))
    const ready = capture.start(root, undefined, edited).then(() => capture)
    const item: Take = {
      ready,
      sessions: new Set(),
      running: new Set(),
      jobs: new Set(),
      streams: new Map(),
      files: new Set(),
      videos: new Map(),
    }
    this.active.set(root, item)
    this.errors.delete(root)
    this.activeChanged()
    void ready.catch((e) => this.failure(root, item, e))
    return item
  }
  private remove(root: string, t: Take) {
    clearTimeout(t.batch)
    clearTimeout(t.save)
    clearTimeout(t.idle)
    for (const pending of t.videos.values()) clearTimeout(pending)
    if (this.active.get(root) === t) {
      this.active.delete(root)
      this.activeChanged()
    }
  }
  private failure(root: string, t: Take, error: unknown) {
    if (this.active.get(root) !== t) return
    this.errors.set(root, String(error).slice(0, 180))
    this.remove(root, t)
  }
  private enqueue(root: string, t: Take, work: (capture: RecordingService) => void) {
    void t.ready.then(work).catch((e) => this.failure(root, t, e))
    if (!t.save)
      t.save = setTimeout(() => {
        t.save = undefined
        void this.flush(root)
      }, 650)
    clearTimeout(t.idle)
    if (!t.running.size && !t.jobs.size) t.idle = setTimeout(() => void this.flush(root, true), 45000)
  }
  private drain(root: string, t: Take) {
    clearTimeout(t.batch)
    t.batch = undefined
    if (!t.files.size && !t.streams.size) return
    const files = [...t.files],
      sessions = [...t.streams.values()]
    t.files.clear()
    t.streams.clear()
    this.enqueue(root, t, (c) => {
      c.observeFiles(files)
      for (const s of sessions) c.observeSession(s)
    })
  }
  private batch(root: string, t: Take) {
    if (!t.batch) t.batch = setTimeout(() => this.drain(root, t), 85)
  }
  session(session: AgentSession) {
    const root = session.projectRoot
    if (!root || !pathWithin(root, session.cwd)) return
    let i = session.messages.length - 1
    while (i >= 0 && (session.messages[i].role !== 'user' || session.messages[i].steering)) i--
    if (i < 0) return
    // A session publication includes previous turns. Never copy them into a
    // newly started episode, including when another conversation has just ended.
    const request = session.messages[i]
    let take = this.active.get(root)
    const first = agentBusy(session.status) && session.messages.at(-1) === request
    if (!take?.sessions.has(session.id) && !first) return
    take ??= this.start(root, request.text.slice(0, 52))
    if (!take) return
    const busy = agentBusy(session.status)
    if (!busy && !take.running.has(session.id)) return
    const newTurn = !take.running.has(session.id)
    take.sessions.add(session.id)
    if (busy) take.running.add(session.id)
    else take.running.delete(session.id)
    const messages = session.messages.slice(i)
    for (const m of messages) {
      if (m.role !== 'user' || (!newTurn && !m.steering)) continue
      for (const ref of m.references ?? []) if (ref.kind === 'file') take.files.add(ref.path)
    }
    if (!busy) for (const c of session.changes) take.files.add(c.path)
    // A bounded coalescing window keeps token traffic away from the disk.
    take.streams.set(session.id, {
      ...session,
      queue: undefined,
      messages: messages.map((m) => ({ ...m })),
      changes: [],
      requests: [],
    })
    if (newTurn || !busy || session.messages.at(-1)?.role === 'tool') this.drain(root, take)
    else this.batch(root, take)
  }
  generation(project: string | null, cwd: string, observation: GenerationFact) {
    if (this.closed) return
    const { jobId, state } = observation
    const known = this.owners.get(jobId)
    const root =
      known ??
      (state !== 'preparing' ? this.journal.jobProject(jobId, cwd) : undefined) ??
      (project && pathWithin(project, cwd) ? project : cwd)
    if (state === 'succeeded' || state === 'failed') {
      this.journal.forgetJob(jobId)
      this.owners.delete(jobId)
    }
    const take = this.start(
      root,
      ({ image: '生成图片 · ', video: '生成视频 · ', audio: '生成音频 · ' }[observation.kind]) + basename(observation.outputPath)
    )
    if (!take) return
    if (jobActive(observation)) {
      if (!known) {
        try {
          this.journal.rememberJob(jobId, root)
        } catch (error) {
          this.errors.set(root, String(error))
        }
      }
      take.jobs.add(jobId)
      this.owners.set(jobId, root)
    } else {
      take.jobs.delete(jobId)
      this.owners.delete(jobId)
    }
    this.drain(root, take)
    this.enqueue(root, take, (c) => c.observeGeneration(cwd, observation))
  }
  changed(event: DirectoryChange) {
    const take = this.active.get(event.root)
    if (!take) return
    for (const dir of event.members ?? [])
      for (const name of dir.names) {
        const path = join(dir.path, name)
        if (!WorkingSet.eligible(event.root, path)) continue
        if (/\.(mp4|webm)$/i.test(name)) {
          // One quiet window per video, not one scan per encoder write.
          clearTimeout(take.videos.get(path))
          if (take.videos.size >= 40 && !take.videos.has(path)) continue
          take.videos.set(
            path,
            setTimeout(() => {
              take.videos.delete(path)
              take.files.add(path)
              this.batch(event.root, take)
            }, 1700)
          )
        } else if (take.files.size < 300) take.files.add(path)
      }
    if (take.files.size) this.batch(event.root, take)
  }
  /** The first overwrite or rename must retain the old bytes and old path.
   * New files use edit() after creation and are excluded from sequence zero. */
  async beforeEdit(root: string | null, path: string) {
    if (!root || !WorkingSet.eligible(root, path)) return
    const existing = this.active.get(root)
    const take = existing ?? this.start(root, '编辑 · ' + basename(path))
    if (!take) return
    if (!existing) take.idle = setTimeout(() => void this.flush(root, true), 45000)
    await take.ready.catch(() => undefined)
  }
  edit(root: string | null, paths: string[]) {
    if (!root || !paths.length) return
    const eligible = paths.filter((path) => WorkingSet.eligible(root, path))
    if (!eligible.length) return
    const take = this.start(root, '编辑 · ' + basename(eligible[0]), eligible)
    if (!take) return
    for (const path of eligible.slice(0, 300)) take.files.add(path)
    this.batch(root, take)
  }
  scene(scene: CanvasScene, viewer?: string | null) {
    const root = scene.root.path,
      t = this.active.get(root)
    if (!t) return
    // Do not extend an episode indefinitely by panning an idle canvas.
    void t.ready.then((c) => c.observeScene(scene, viewer)).catch((e) => this.failure(root, t, e))
    if (!t.save)
      t.save = setTimeout(() => {
        t.save = undefined
        void this.flush(root)
      }, 650)
  }
  async flush(root: string, seal = false) {
    const take = this.active.get(root)
    if (!take) return
    if (seal) for (const path of take.videos.keys()) take.files.add(path)
    this.drain(root, take)
    clearTimeout(take.save)
    take.save = undefined
    if (seal) {
      this.sealing.set(root, (this.sealing.get(root) ?? 0) + 1)
      this.remove(root, take)
    }
    try {
      const capture = await take.ready
      await capture.checkpoint()
    } catch (e) {
      if (seal) this.errors.set(root, String(e))
      else this.failure(root, take, e)
    } finally {
      if (seal) {
        const remaining = this.sealing.get(root)! - 1
        if (remaining) this.sealing.set(root, remaining)
        else {
          this.sealing.delete(root)
          await this.sweep(root)
        }
      }
    }
  }
  private sweep(root: string) {
    return this.journal.sweep(root, () => this.active.has(root) || this.sealing.has(root))
  }
  asset(root: string, id: string, hash: string) {
    return this.journal.asset(root, id, hash)
  }
  async list(root: string) {
    await this.flush(root)
    return { ...this.journal.list(root), warning: this.errors.get(root) }
  }
  async load(root: string, id: string) {
    await this.flush(root)
    return this.journal.load(root, id)
  }
  async export(root: string, id: string, count: number, segments: TimeSegment[], destination: string) {
    const bundle = await this.journal.load(root, id, count)
    bundle.presentation.segments = segments
    parseReplay(bundle, { allowExternal: true })
    return exportFolder(bundle, this.journal.mediaDirectory(root), destination)
  }
  async configure(root: string, enabled: boolean) {
    this.journal.setEnabled(root, enabled)
    if (!enabled) await this.flush(root, true)
    return this.list(root)
  }
  async clear(root: string) {
    const paused = !this.journal.enabled(root)
    if (!paused) await this.configure(root, false)
    this.journal.clear(root)
    await this.sweep(root)
    this.errors.delete(root)
    if (!paused) this.journal.setEnabled(root, true)
    return this.list(root)
  }
  /** The recording ended: close every open episode, so nothing more is saved until the next one. */
  async recordingStopped() {
    await Promise.all([...this.active.keys()].map((root) => this.flush(root, true)))
  }
  async close() {
    this.closed = true
    await Promise.all([...this.active.keys()].map((root) => this.flush(root, true)))
    this.journal.close()
  }
}
