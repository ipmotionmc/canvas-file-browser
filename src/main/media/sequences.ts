import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { jobActive, type SequenceBoard, type SequenceSlot } from '@core/media'
import { seedSuffix } from '@core/seed'
import {
  sequenceSchema,
  type ImageInput,
  type VideoInput,
  inputIssue,
  type SequenceInput,
  type MediaJobView,
} from './contracts'
import type { VideoPixelRange } from '@core/referenceVideo'
import type { MediaScope } from './service'
import { MediaError, outputTarget, promptPaths, referencesFor, scopedFile, validateReferences } from './files'
import { fileHash } from './seeds'
import type { AssemblyPlan } from './assemblyPlan'

const checkpoint = z.strictObject({
  id: z.uuid(),
  createdAt: z.number(),
  scope: z.strictObject({ sessionId: z.string(), turnId: z.string(), cwd: z.string() }),
  input: sequenceSchema,
  hashes: z.record(z.string(), z.string()),
  attempted: z.array(z.string()),
  errors: z.record(z.string(), z.string()),
  stopped: z.boolean(),
  outputPath: z.string().optional(),
})
type Plan = z.infer<typeof checkpoint>
type Kind = 'image' | 'video'
type Step = { index: number; kind: Kind; key: string }
type Job = { view: MediaJobView; hash?: string }
interface Host {
  cooldown(kind: Kind): number
  available(): boolean
  check(scope: MediaScope, input: SequenceInput): Promise<VideoPixelRange | undefined>
  lookup(scope: MediaScope, key: string): Job | undefined
  submit(
    scope: MediaScope,
    kind: Kind,
    input: ImageInput | VideoInput,
    hashes: Record<string, string>,
    signal: AbortSignal
  ): Promise<void>
  render(
    scope: MediaScope,
    plan: AssemblyPlan,
    signal: AbortSignal,
    report: (text: string) => void
  ): Promise<string>
}
export class SlotsFull extends MediaError {}
export interface SequenceProgress {
  id: string
  at: number
  text: string
  state: 'running' | 'completed' | 'failed'
  file?: string
  stopped: boolean
  board: SequenceBoard
}

const message = (error: unknown) => (error instanceof MediaError ? error.message : '处理分镜失败，请检查项目文件')
const sameSession = (a: MediaScope, b: Pick<MediaScope, 'cwd' | 'sessionId'>) =>
  a.sessionId === b.sessionId && a.cwd === b.cwd
// Colons are forbidden in caller-provided IDs, so a regular tool call cannot claim a step.
const keyFor = (p: Plan, i: number, kind: Kind) => p.id + ':' + i + ':' + kind

// Validate the entire plan before any remote call. Pin the original references so
// that a file replaced during a long wait cannot silently become an upload.
async function preflight(root: string, input: SequenceInput, pixels?: VideoPixelRange) {
  const hashes: Record<string, string> = Object.create(null)
  const paths = new Set<string>()
  async function reserve(path: string, kind: Kind, seed = true) {
    const target = await outputTarget(root, path, kind, false)
    const stem = target.replace(/\.[^.]+$/, '')
    if (paths.has(stem)) throw new MediaError('分镜输出请使用不同的文件名')
    paths.add(stem)
    if (seed && (await fs.lstat(stem + seedSuffix).catch(() => null)))
      throw new MediaError('同名的分镜节点已存在，请更换输出文件名')
  }
  if (input.film) await reserve(input.film.outputPath, 'video', false)
  for (const { image, video } of input.shots) {
    for (const part of [image, video]) {
      if (!part) continue
      const kind = part === image ? 'image' : 'video'
      await reserve(part.outputPath, kind)
      const refs = await referencesFor(root, part.prompt, part.references)
      for (const ref of refs) hashes[ref.relativePath] ??= await fileHash(ref.path)
      if (kind === 'video' && image) {
        refs.push({ kind: 'image', mime: 'image/png', path: '', relativePath: '', bytes: 0 })
      }
      const mode = refs.length ? 'reference' as const : 'text' as const
      const issue = inputIssue(kind, { ...part, requestId: '', ...(kind === 'video' && { mode }) } as ImageInput | VideoInput, refs.map((r) => r.kind))
      if (issue) throw new MediaError(issue)
      validateReferences(kind, refs, kind === 'image' ? undefined : mode, pixels, part.model)
    }
  }
  return hashes
}

export class SequenceQueue {
  private plans = new Map<string, Plan>()
  private controllers = new Map<string, AbortController>()
  private writes = Promise.resolve()
  private admissions = Promise.resolve()
  private worker?: Promise<void>
  private dirty = false
  private closing = false
  private waiters = new Map<() => void, string>()
  private filmPhase = new Map<string, string>()
  private dispatching?: string
  private wake?: ReturnType<typeof setTimeout>
  private wakeAt = Infinity

  private wakeAfter(ms: number) {
    const wait = Math.min(ms, 2147483647)
    if (this.wakeAt <= Date.now() + wait) return
    clearTimeout(this.wake)
    this.wakeAt = Date.now() + wait
    this.wake = setTimeout(() => {
      this.wakeAt = Infinity
      this.kick()
    }, wait)
    this.wake.unref()
  }
  private active = new Set<string>()
  get hasActivePlans() { return this.active.size > 0 }
  onProgress?: (scope: MediaScope, progress: SequenceProgress) => void

  constructor(
    private directory: string,
    private host: Host
  ) {}
  async initialize() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    for (const name of await fs.readdir(this.directory)) {
      if (!name.endsWith('.json')) continue
      const p = checkpoint.parse(JSON.parse(await fs.readFile(join(this.directory, name), 'utf8')))
      if (name !== p.id + '.json') throw new MediaError('分镜记录不匹配')
      this.plans.set(p.id, p)
      if (!p.stopped && !p.outputPath && !p.errors.film) this.active.add(p.id)
    }
  }
  private save(p: Plan) {
    const text = JSON.stringify(p)
    const path = join(this.directory, p.id + '.json')
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        await fs.writeFile(path + '.tmp', text, { mode: 0o600 })
        await fs.rename(path + '.tmp', path)
      })
    return this.writes
  }
  private find(scope: MediaScope, requestId: string) {
    return [...this.plans.values()].find((p) => sameSession(p.scope, scope) && p.input.requestId === requestId)
  }
  // A queued shot already occupies its turn budget even if both provider slots are busy.
  reserved(scope: MediaScope, kind: Kind) {
    let count = 0
    for (const id of this.active) {
      const p = this.plans.get(id)!
      if (!sameSession(p.scope, scope) || p.scope.turnId !== scope.turnId) continue
      p.input.shots.forEach((shot, i) => {
        const key = keyFor(p, i, kind)
        if (shot[kind] && !p.errors[key] && !this.host.lookup(scope, key)) count++
      })
    }
    return count
  }
  /** Whether this turn already planned under the request ID. */
  has(scope: MediaScope, requestId: string) { return !!this.find(scope, requestId) }
  enqueue(scope: MediaScope, input: SequenceInput, signal?: AbortSignal) {
    const result = this.admissions.then(async () => {
      const existing = this.find(scope, input.requestId)
      if (existing) {
        if (JSON.stringify(existing.input) !== JSON.stringify(input))
          throw new MediaError('此分镜 requestId 已用于另一份计划')
        return this.view(existing)
      }
      const pixels = await this.host.check(scope, input)
      const hashes = await preflight(scope.cwd, input, pixels)
      if (this.closing || signal?.aborted) throw new MediaError('分镜任务已停止')
      const p: Plan = {
        id: randomUUID(),
        createdAt: Date.now(),
        scope: { cwd: scope.cwd, sessionId: scope.sessionId, turnId: scope.turnId },
        input,
        hashes,
        attempted: [],
        errors: {},
        stopped: false,
      }
      await this.save(p)
      this.plans.set(p.id, p)
      this.active.add(p.id)
      if (signal?.aborted && !this.closing) await this.stop(p)
      this.notify(p)
      this.kick()
      return this.view(p)
    })
    this.admissions = result.then(
      () => {},
      () => {}
    )
    return result
  }
  private inspect(p: Plan) {
    const ready: Step[] = []
    const shots = p.input.shots.map((shot, index) => {
      const read = (
        kind: Kind
      ): MediaJobView | { state: 'failed' | 'interrupted' | 'queued' | 'stopped'; error?: string } => {
        const key = keyFor(p, index, kind)
        const job = this.host.lookup(p.scope, key)?.view
        if (job) return job
        if (p.errors[key]) return { state: 'failed', error: p.errors[key] }
        if (this.dispatching === key) return { state: 'queued' }
        if (p.attempted.includes(key)) return { state: 'interrupted', error: '未确认原任务，请勿重复提交' }
        if (!p.stopped) ready.push({ index, kind, key })
        return { state: p.stopped ? 'stopped' : 'queued' }
      }
      const image = shot.image ? read('image') : undefined
      const video = !image || image.state === 'succeeded' ? read('video') : undefined
      return { image, video }
    })
    const steps = shots.flatMap((s) => [s.image, s.video])
    const completed = shots.filter((s) => s.video?.state === 'succeeded').length
    let state = 'succeeded'
    if (p.stopped) state = 'stopped'
    else if (steps.some((s) => s && (s.state === 'queued' || ('jobId' in s && jobActive(s))))) state = 'running'
    else if (steps.some((s) => s?.state === 'interrupted')) state = 'interrupted'
    else if (completed !== shots.length || p.errors.film) state = 'failed'
    else if (p.input.film && !p.outputPath) state = 'assembling'
    const waits = ready.map(step=>this.host.cooldown(step.kind)).filter(ms=>ms>0)
    return {
      ready,
      view: {
        requestId: p.input.requestId,
        state,
        completed,
        ...(waits.length && { retryAfterSeconds: Math.ceil(Math.min(...waits) / 1000) }),
        shots,
        outputPath: p.outputPath,
        error: p.errors.film,
      },
    }
  }
  private view(p: Plan) {
    return this.inspect(p).view
  }
  private progress(p: Plan): SequenceProgress {
    const { state, completed, shots, error, retryAfterSeconds } = this.view(p)
    const count = completed + ' / ' + shots.length + ' 镜'
    let text = retryAfterSeconds ? `服务限流，未提交的镜头等待约 ${retryAfterSeconds} 秒` : '正在生成'
    if (state === 'stopped') text = '已停止后续步骤，已提交的任务仍会保存'
    if (state === 'assembling') text = this.filmPhase.get(p.id) ?? '正在合成成片'
    if (state === 'interrupted') text = '有任务待核对，请查看原任务状态'
    if (state === 'failed')
      text = error || shots.map((s) => s.image?.error || s.video?.error).find(Boolean) || '部分镜头未完成'
    if (state === 'succeeded') text = p.outputPath ? '成片已保存' : '视频已保存'
    const slot = (step: NonNullable<(typeof shots)[number]['image']>): SequenceSlot =>
      'jobId' in step ? { jobId: step.jobId, state: step.state } : step
    const board: SequenceBoard = {
      shots: shots.map(({ image, video }, i) => {
        const target = p.input.shots[i].video
        const waiting = p.stopped
          ? 'stopped'
          : image?.state === 'failed' || image?.state === 'interrupted'
            ? 'blocked'
            : 'waiting'
        return {
          name: basename(target.outputPath),
          durationSeconds: target.durationSeconds,
          image: image && slot(image),
          video: video ? slot(video) : { state: waiting },
        }
      }),
    }
    if (p.input.film) {
      let phase = '等待镜头完成'
      if (state === 'assembling' || state === 'succeeded') phase = text
      if (state === 'failed' || state === 'interrupted') phase = error ? '合成未完成' : '镜头未齐，暂未合成'
      if (p.stopped) phase = '已停止合成'
      board.film = { phase, error }
    }
    return {
      id: p.id,
      at: p.createdAt,
      stopped: p.stopped,
      board,
      text: count + ' · ' + text,
      file: p.outputPath,
      state:
        state === 'succeeded' ? 'completed' : ['running', 'assembling'].includes(state) ? 'running' : 'failed',
    }
  }
  forSession(sessionId: string, cwd: string) {
    return [...this.plans.values()]
      .filter((p) => sameSession(p.scope, { sessionId, cwd }))
      .map((p) => this.progress(p))
  }
  private notify(p: Plan) {
    for (const [resolve, id] of this.waiters) if (p.id === id) resolve()
    this.publish(p)
  }
  private publish(p: Plan) {
    try {
      this.onProgress?.(p.scope, this.progress(p))
    } catch {
      /* A closed view cannot stop the worker. */
    }
  }
  async status(
    scope: MediaScope,
    requestId: string | undefined,
    waitSeconds = 0,
    stop = false,
    signal?: AbortSignal
  ) {
    if (!requestId) {
      if (stop) throw new MediaError('停止分镜需要指定 requestId')
      return {
        sequences: [...this.plans.values()]
          .filter((p) => sameSession(p.scope, scope))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 10)
          .map((p) => {
            const { requestId, state, completed, shots, outputPath } = this.view(p)
            return { requestId, state, completed, total: shots.length, outputPath }
          }),
      }
    }
    const p = this.find(scope, requestId)
    if (!p) throw new MediaError('此会话没有该分镜计划')
    if (stop) await this.stop(p)
    if (
      !signal?.aborted &&
      !this.closing &&
      waitSeconds &&
      ['running', 'assembling'].includes(this.view(p).state)
    ) {
      await new Promise<void>((resolve) => {
        const done = () => {
          this.waiters.delete(done)
          signal?.removeEventListener('abort', done)
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(done, waitSeconds * 1000)
        this.waiters.set(done, p.id)
        signal?.addEventListener('abort', done, { once: true })
      })
    }
    return this.view(p)
  }
  async stopById(sessionId: string, cwd: string, id: string) {
    const p = this.plans.get(id)
    if (!p || !sameSession(p.scope, { sessionId, cwd })) throw new MediaError('此会话没有该分镜计划')
    await this.stop(p)
  }
  private async stop(p: Plan) {
    if (p.stopped || ['succeeded', 'failed'].includes(this.view(p).state)) return
    p.stopped = true
    this.active.delete(p.id)
    this.controllers.get(p.id)?.abort()
    await this.save(p)
    this.notify(p)
  }
  stopTurn(scope: MediaScope) {
    for (const p of this.plans.values()) {
      if (sameSession(p.scope, scope) && p.scope.turnId === scope.turnId) void this.stop(p).catch(() => {})
    }
  }
  // A single dispatcher admits work. The host owns the long-running provider
  // calls and wakes us on completion, including after restored video polling.
  kick() {
    if (this.closing || !this.active.size) return
    this.dirty = true
    if (this.worker) return
    this.worker = this.drain().finally(() => {
      this.worker = undefined
      if (this.dirty) this.kick()
    })
    void this.worker.catch(() => {})
  }
  private async drain() {
    while (this.dirty && !this.closing) {
      this.dirty = false
      for (const id of this.active) {
        if (this.closing) break
        const p = this.plans.get(id)!
        const { ready, view } = this.inspect(p)
        const controller = new AbortController()
        this.controllers.set(p.id, controller)
        try {
          for (const step of ready) {
            if (this.closing || p.stopped || !this.host.available()) break
            const wait = this.host.cooldown(step.kind)
            if (wait > 0) {
              this.wakeAfter(wait)
              continue
            }
            this.dispatching = step.key
            try {
              await this.dispatch(p, step, controller.signal)
              this.publish(p)
            } finally {
              this.dispatching = undefined
            }
          }
          if (view.state === 'assembling') {
            this.notify(p)
            await this.render(p, controller.signal)
          }
        } finally {
          this.controllers.delete(p.id)
          if (['succeeded', 'failed', 'stopped'].includes(this.view(p).state)) this.active.delete(p.id)
          this.notify(p)
        }
      }
    }
  }
  private async dispatch(p: Plan, { index, kind, key }: Step, signal: AbortSignal) {
    const shot = p.input.shots[index]
    const hashes = { ...p.hashes }
    let input: ImageInput | VideoInput
    if (kind === 'image') input = { ...shot.image!, requestId: key }
    else {
      const image = this.host.lookup(p.scope, keyFor(p, index, 'image'))
      const references = [...(shot.video.references ?? [])]
      if (image?.hash) {
        references.unshift(image.view.outputPath)
        hashes[image.view.outputPath] = image.hash
      }
      input = {
        ...shot.video,
        references,
        requestId: key,
        mode: references.length || promptPaths(shot.video.prompt).length ? 'reference' : 'text',
      }
    }
    p.attempted.push(key)
    try {
      await this.save(p)
      signal.throwIfAborted()
      if (shot.image && kind === 'video' && !this.host.lookup(p.scope, keyFor(p, index, 'image'))?.hash)
        throw new MediaError('关键帧缺少来源记录')
      await this.host.submit(p.scope, kind, input, hashes, signal)
    } catch (error) {
      if (error instanceof SlotsFull || signal.aborted) {
        const wait = this.host.cooldown(kind)
        if (wait > 0 && !signal.aborted) this.wakeAfter(wait)
        p.attempted = p.attempted.filter((k) => k !== key)
      } else p.errors[key] = message(error)
      await this.save(p)
    }
  }
  private async render(p: Plan, signal: AbortSignal) {
    try {
      const clips = []
      for (const [i, shot] of p.input.shots.entries()) {
        const job = this.host.lookup(p.scope, keyFor(p, i, 'video'))!
        const path = job.view.outputPath
        if ((await fileHash(await scopedFile(p.scope.cwd, path))) !== job.hash)
          throw new MediaError('镜头文件已变更，未合成')
        clips.push({ path, durationSeconds: shot.video.durationSeconds })
      }
      p.outputPath = await this.host.render(
        p.scope,
        { ...p.input.film!, clips, checkOnly: false },
        signal,
        (text) => {
          if (signal.aborted || this.filmPhase.get(p.id) === text) return
          this.filmPhase.set(p.id, text)
          // Local encoder ticks update the card without waking the Agent's long poll.
          this.publish(p)
        }
      )
    } catch (error) {
      if (signal.aborted) return
      p.errors.film = message(error)
    } finally {
      this.filmPhase.delete(p.id)
    }
    await this.save(p)
  }
  async settle() {
    await this.admissions
    while (this.worker) await this.worker
    await this.writes
  }
  async close() {
    this.closing = true
    clearTimeout(this.wake)
    for (const resolve of this.waiters.keys()) resolve()
    for (const controller of this.controllers.values()) controller.abort()
    await this.settle()
  }
}
