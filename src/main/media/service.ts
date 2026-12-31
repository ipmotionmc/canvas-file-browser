import { legacyModel, mediaModel, offeredDefault, type MediaKind } from '@core/mediaModels'
import { randomUUID, createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { jobActive, taskLimit, type ProjectJob } from '@core/media'
import { basename, dirname, extname, join, relative } from 'node:path'
import { z } from 'zod'
import { createMediaBridge, type AssemblyContext } from './agentBridge'
import { SequenceQueue, SlotsFull } from './sequences'
import type { AssemblyPlan } from './assemblyPlan'
import { assemble } from './assembly'
import { binary } from './ffmpeg'
import { SubmissionLimited } from './providers/transport'
import { channelSchema, legacyVideoChannel, type Channel, type GenerationProvider } from './providers/contracts'
import {
  jobLimits,
  imageSchema,
  sequenceSchema,
  videoSchema,
  audioSchema,
  inputIssue,
  type AudioInput,
  type MediaJobView,
  type MediaToolBridge,
  type ImageInput,
  type VideoInput,
} from './contracts'
import {
  MediaError,
  outputTarget,
  promptPaths,
  referencesFor,
  validateReferences,
  within,
  writeExclusive,
} from './files'

import { Transcripts } from './transcripts'
import { fetchVideoResult } from './videoResult'
import { SeedArchive, originSchema, digest, recipeFrom, readSeed, saveSeed, type Origin } from './seeds'
import { encodeSeed, seedName, type Seed } from '@core/seed'

interface Draft {
  path: string
  seed: Seed
}
interface Job extends MediaJobView {
  linkedSessionId?: string
  origin?: Origin
  sessionId: string
  turnId: string
  requestId: string
  fingerprint: string
  cwd: string
  providerId?: string
  videoChannel?: Channel
}
export interface MediaScope {
  linkedSessionId?: string
  sessionId: string
  turnId: string
  cwd: string
}
export class MediaService {
  archive: SeedArchive
  sequences!: SequenceQueue
  onChange?: (cwd: string, path: string) => void
  onObservation?: (cwd: string, session: string, event: import('@core/replay/generation').GenerationFact) => void
  onSessionJob?: (id: string, cwd: string, job: MediaJobView) => void
  private jobs = new Map<string, Job>()
  private submittedSeeds = new Map<string, Job>()
  private tasks = new Map<string, Promise<void>>()
  private cooldownUntil = { image: 0, video: 0, audio: 0 }
  private recoveryQueue = new Set<Job>()
  private admissions = new Map<string, { fingerprint: string; result: Promise<MediaJobView> }>()
  private listeners = new Map<string, Set<(job: MediaJobView) => void>>()
  private writes = Promise.resolve()
  private closing = false
  get hasActiveJobs() { return !!(this.tasks.size || this.admissions.size || this.rendering || this.transcripts.active || this.sequences?.hasActivePlans) }
  private rendering = false
  private shutdown = new AbortController()
  private transcripts = new Transcripts({
    provider: () => this.provider, signal: this.shutdown.signal,
    changed: (cwd, path) => { try { this.onChange?.(cwd, path) } catch { /* Closing a window cannot interrupt the work. */ } },
  })
  constructor(
    private directory: string,
    private provider: GenerationProvider,
    private options: { pollMs?: number; protectedPaths?: string[] } = {}
  ) {
    this.archive = new SeedArchive(directory, (id) => this.submittedSeeds.has(id))
    this.watchProvider()
  }
  /** The generation service became available, unavailable or changed what it offers. */
  onCapabilities?: () => void
  private watchProvider() { this.provider.onChange = () => this.onCapabilities?.() }
  /** The account that pays signed in or out: ask the service again what it offers. */
  refreshProvider() { void this.provider.refresh?.().catch(() => {}) }
  get remote() {
    const { url, connected } = this.provider
    return url ? { url, connected: !!connected } : undefined
  }
  /** Finished results, for counting. */
  *produced() {
    for (const { state, kind, model, createdAt, cwd, sessionId, linkedSessionId } of this.jobs.values())
      if (state === 'succeeded') yield { kind, model: model ?? legacyModel[kind], at: createdAt, cwd, session: linkedSessionId ?? sessionId }
  }
  async initialize() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    this.directory = await fs.realpath(this.directory)
    this.archive = new SeedArchive(this.directory, (id) => this.submittedSeeds.has(id))
    await this.archive.initialize()
    this.sequences = this.createSequenceQueue()
    await this.sequences.initialize()
    await this.loadJobs()
  }
  async openProject(root:string) {
    await this.archive.openProject(await fs.realpath(root))
  }
  private remaining(scope: MediaScope, kind: Job['kind'], queued = true) {
    // Shot plans only contain pictures and videos.
    const maximum = jobLimits[`${kind}JobsPerTurn`]
    let used = queued && kind !== 'audio' ? this.sequences.reserved(scope, kind) : 0
    for (const job of this.jobs.values())
      if (job.sessionId === scope.sessionId && job.turnId === scope.turnId && job.kind === kind) used++
    return Math.max(0, maximum - used)
  }
  private createSequenceQueue() {
    return new SequenceQueue(join(this.directory, 'sequences'), {
      cooldown: kind => Math.max(0, this.cooldownUntil[kind] - Date.now()),
      available: () => !this.closing && this.tasks.size < jobLimits.concurrentJobs,
      check: async (scope, input) => {
        await this.checkRoot(scope.cwd)
        const caps = await this.freshCapabilities()
        const images = input.shots.filter((s) => s.image).length
        if (
          !caps.video ||
          (images && !caps.image) ||
          (!caps.references &&
            input.shots.some((s) => s.image || s.video.references?.length || promptPaths(s.video.prompt).length))
        )
          throw new MediaError('请先配置分镜所需的图片、视频或参考素材服务')
        const availableImages = this.remaining(scope, 'image')
        const availableVideos = this.remaining(scope, 'video')
        if (images > availableImages || input.shots.length > availableVideos)
          throw new MediaError(
            `本轮还可生成 ${availableImages} 张图、${availableVideos} 段视频。计划需要 ${images} 张图、${input.shots.length} 段视频，未提交任何镜头。`
          )
        if (input.film) await Promise.all([binary('ffmpeg'), binary('ffprobe')])
        return caps.referenceVideo
      },
      lookup: (scope, key) => {
        const job = [...this.jobs.values()].find(
          (j) =>
            j.requestId === key &&
            j.sessionId === scope.sessionId &&
            j.turnId === scope.turnId &&
            j.cwd === scope.cwd
        )
        if (job) return { view: this.view(job), hash: job.origin?.hash }
      },
      submit: async (scope, kind, input, hashes, signal) => {
        await this.submit(scope, kind, input, undefined, { hashes, signal })
      },
      render: async (scope, plan, signal, report) => {
        await this.render(scope, { ...plan, checkOnly: true }, signal, () => {})
        const result = await this.render(scope, plan, signal, report)
        if (!result.outputPath) throw new MediaError('合成未保存')
        try {
          this.onChange?.(scope.cwd, result.outputPath)
        } catch {
          /* The film was saved even if the view closed. */
        }
        return result.outputPath
      },
    })
  }
  private async loadJobs() {
    let raw: string
    try {
      raw = await fs.readFile(join(this.directory, 'jobs.json'), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    // Refuse malformed durable state instead of silently losing paid job IDs.
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) throw new MediaError('媒体任务记录损坏')
    for (const row of rows) {
      const parsed = z
        .object({
          jobId: z.string().uuid(),
          sessionId: z.string(),
          linkedSessionId: z.string().optional(),
          turnId: z.string(),
          requestId: z.string(),
          fingerprint: z.string(),
          cwd: z.string(),
          kind: z.enum(['image', 'video', 'audio']),
          state: z.enum(['preparing', 'submitted', 'running', 'succeeded', 'failed', 'interrupted']),
          phase: z.string(),
          outputPath: z.string(),
          references: z.array(z.string()),
          createdAt: z.number(),
          updatedAt: z.number(),
          providerId: z.string().optional(),
          videoChannel: channelSchema.optional(),
          origin: originSchema.optional(),
          error: z.string().optional(),
          detail: z.string().optional(),
        })
        .strict()
        .parse(row)
      const job: Job = parsed
      if (['preparing', 'submitted', 'running'].includes(job.state)) {
        job.state = 'interrupted'
        job.phase = job.providerId ? '可恢复原任务查询' : '未取得远端任务号，请核对生成结果，切勿重复提交'
      }
      if (
        job.origin?.hash &&
        job.state !== 'succeeded' &&
        (await this.archive.recover(job.origin).catch(() => false))
      ) {
        job.state = 'succeeded'
        job.phase = '已恢复本地成品'
        job.error = job.detail = undefined
      }
      this.jobs.set(job.jobId, job)
      if (job.origin) this.submittedSeeds.set(job.origin.seed.seedId.toLowerCase(), job)
    }
    await this.persist()
  }
  replaceProvider(provider: GenerationProvider) {
    if (this.hasActiveJobs) throw new Error('生成任务进行中')
    this.provider = provider
    this.watchProvider()
  }
  capabilities() {
    return this.provider.capabilities()
  }
  /** Asks the service first when the remembered answer is stale, so a client that just started does not report it unavailable. */
  async freshCapabilities(): Promise<import('@core/referenceVideo').MediaCapabilities & { reason?: string }> {
    try { await this.provider.ready?.() }
    catch (error) { return { ...this.provider.capabilities(), reason: error instanceof Error ? error.message : String(error) } }
    return this.provider.capabilities()
  }
  cards(root: string, items: import('@core/types').Entry[], recipes?: Map<string,import('@core/projectSearch').Recipe[]>) {
    return this.archive.cards(root, items, [...this.jobs.values()], recipes)
  }
  updateSeed(root: string, path: string, expected: Seed, next: Seed) {
    return this.archive.withSeed(expected.seedId, async () => {
      if (this.submittedSeeds.has(expected.seedId.toLowerCase())) throw new MediaError('这个节点已提交生成，不能再修改')
      return this.archive.updateDraft(root, path, expected, next)
    })
  }
  /** Try a failed node again in place. Anything that may still finish, or already did, stays locked. */
  renewSeed(root: string, path: string, expected: Seed, next: Seed) {
    return this.archive.withSeed(expected.seedId, async () => {
      const job = this.submittedSeeds.get(expected.seedId.toLowerCase())
      if (job?.state !== 'failed' || job.cwd !== root) throw new MediaError('只有生成失败的节点可以重试')
      return this.archive.renew(root, path, expected, next)
    })
  }
  submitSeed(root: string, path: string, expected: Seed, linkedSessionId?: string) {
    return this.archive.withSeed(expected.seedId, () => this.submitDraft(root, path, expected, linkedSessionId))
  }
  private async submitDraft(root: string, path: string, expected: Seed, linkedSessionId?: string) {
    const seed = await readSeed(root, path)
    if (encodeSeed(expected) !== encodeSeed(seed)) throw new MediaError('提示词已修改，请重新打开')
    const prior = this.submittedSeeds.get(seed.seedId.toLowerCase())
    if (
      prior &&
      prior.cwd === root &&
      prior.origin?.seedPath === path &&
      prior.origin.seedHash === digest(encodeSeed(seed))
    )
      return this.view(prior)
    await this.archive.checkDraft(root, path, seed)
    if (seed.kind === 'audio' && seed.model === 'unconfigured') throw new MediaError('这个旧音频节点不能直接生成，请用「重新生成」')
    const common = {
      requestId: seed.seedId,
      prompt: seed.prompt,
      references: seed.references.map((r) => r.path),
      outputPath: relative(root, join(dirname(path), seed.outputName)),
    }
    if (seed.kind === 'audio') {
      const { speechRate, loudness, pitch, subtitles } = seed.parameters
      return this.submit(
        { sessionId: 'seed:' + digest(root), turnId: seed.seedId, cwd: root, linkedSessionId },
        'audio', audioSchema.parse({ ...common, speechRate, loudness, pitch, subtitles }), { seed, path }
      )
    }
    // Always named: what the service takes for the default depends on what it offers.
    const model = { aspectRatio: seed.parameters.aspectRatio, model: seed.model }
    const input =
      seed.kind === 'image'
        ? imageSchema.parse({ ...common, ...model, imageSize: seed.parameters.imageSize, quality: seed.parameters.quality,
            thinking: seed.parameters.thinking, search: seed.parameters.search })
        : videoSchema.parse({
            ...common, ...model,
            mode: seed.parameters.mode,
            durationSeconds: seed.parameters.durationSeconds,
            generateAudio: seed.parameters.generateAudio,
            // Omit defaults so a job recorded before these options keeps its request fingerprint.
            ...(seed.parameters.resolution !== '720p' && { resolution: seed.parameters.resolution }),
            ...(seed.parameters.returnLastFrame && { returnLastFrame: true }),
          })
    // Conversation association never changes the seed's billing/idempotency identity.
    return this.submit(
      { sessionId: 'seed:' + digest(root), turnId: seed.seedId, cwd: root, linkedSessionId },
      seed.kind,
      input,
      {
        seed,
        path,
      }
    )
  }
  canResume(id: string) {
    const job = this.jobs.get(id)
    return job?.kind === 'video' && job.state === 'interrupted' && !!job.providerId
  }
  // Desktop only. The workspace server already schedules recovery per tenant.
  resumePendingVideos() {
    if (this.closing) return
    for (const job of this.jobs.values()) {
      if (!this.canResume(job.jobId) || this.tasks.has(job.jobId)) continue
      this.queueRecovery(job)
    }
    this.drainRecovery()
    this.sequences.kick()
  }
  private queueRecovery(job: Job) {
    job.state = 'submitted'
    job.phase = '等待恢复原任务'
    job.error = job.detail = undefined
    this.recoveryQueue.add(job)
  }
  private drainRecovery() {
    for (const job of this.recoveryQueue) {
      if (this.closing || this.tasks.size >= jobLimits.concurrentJobs) break
      this.recoveryQueue.delete(job)
      this.resumeJob(job)
    }
  }
  private track(job: Job, task: Promise<void>) {
    const tracked = task.finally(() => {
      this.tasks.delete(job.jobId)
      this.drainRecovery()
      this.sequences.kick()
    })
    this.tasks.set(job.jobId, tracked)
    void tracked.catch(() => {})
  }
  private resumeJob(job: Job) {
    job.state = 'submitted'
    job.phase = '正在恢复查询'
    job.error = job.detail = undefined
    const task = this.changed(job)
      .then(() => this.poll(job))
      .catch(async (error) => {
        if (this.closing) return
        job.state = 'interrupted'
        job.phase = '远端任务保留，可继续查询'
        job.error = error instanceof MediaError ? error.message : '查询暂时失败'
        job.detail = error instanceof MediaError ? error.detail : undefined
        await this.changed(job)
      })
    this.track(job, task)
  }
  async resume(root: string, id: string) {
    const job = this.jobs.get(id)
    if (!job || !within(root, job.cwd) || !job.origin || !job.providerId)
      throw new MediaError('未找到可恢复的任务')
    return this.status(job, id, 0)
  }
  private async checkRoot(cwd: string) {
    const root = await fs.realpath(cwd)
    if (root !== cwd || within(root, this.directory) || this.options.protectedPaths?.some((p) => within(root, p)))
      throw new MediaError('生成工作目录包含私密配置，请改用独立素材目录')
    return root
  }
  private async render(
    scope: MediaScope,
    plan: AssemblyPlan,
    signal: AbortSignal,
    notify: (text: string) => void
  ) {
    if (this.closing || this.rendering) throw new MediaError('本机合成正在进行或已停止，请稍后再试')
    this.rendering = true
    try {
      return await assemble(
        await this.checkRoot(scope.cwd),
        plan,
        AbortSignal.any([signal, this.shutdown.signal]),
        notify
      )
    } finally {
      this.rendering = false
    }
  }
  /** A manuscript and subtitles beside a recording or a video. */
  async transcribe(root: string, path: string, speakers = false) {
    return this.transcripts.finish(await this.checkRoot(root), path, speakers)
  }
  bridge(scope: MediaScope, progress?: (job: MediaJobView) => void, context?: AssemblyContext): MediaToolBridge {
    if (progress) this.listeners.set(scope.sessionId, new Set([progress]))
    const make = (kind: MediaKind, input: ImageInput | VideoInput | AudioInput) => this.submit(scope, kind, this.named(kind, input))
    return createMediaBridge({
      capabilities: async () => {
        const caps = await this.freshCapabilities()
        // What the account has left, for a service that is paid with it.
        const balance = caps.prices && await context?.balance?.().catch(() => undefined)
        return { ...caps, ...(balance !== undefined && { balance }) }
      },
      remaining: () => ({ images: this.remaining(scope, 'image'), videos: this.remaining(scope, 'video'), audio: this.remaining(scope, 'audio') }),
      report: context?.report,
      assemblyAvailable: () =>
        Promise.all([binary('ffmpeg'), binary('ffprobe')]).then(
          () => true,
          () => false
        ),
      assemble: (plan, notify) => this.render(scope, plan, context?.signal ?? this.shutdown.signal, notify),
      sequence: async (input) => {
        // Through the schema again, so a plan read back from disk compares equal key for key.
        const named = sequenceSchema.parse({ ...input, shots: input.shots.map(s => ({ ...s, video: this.named('video', s.video), ...(s.image && { image: this.named('image', s.image) }) })) })
        return this.sequences.enqueue(scope, named, context?.signal)
      },
      sequenceStatus: ({ requestId, waitSeconds, stop }) =>
        this.sequences.status(scope, requestId, waitSeconds, stop, context?.signal),
      image: (input) => make('image', input),
      video: (input) => make('video', input),
      audio: (input) => make('audio', input),
      status: (id, waitSeconds) => this.status(scope, id, waitSeconds),
      transcribe: async ({ path, speakers, waitSeconds }) => this.transcripts.ask(await this.checkRoot(scope.cwd), path, !!speakers, waitSeconds ?? 30),
    })
  }
  detach(sessionId: string) {
    this.listeners.delete(sessionId)
  }
  projectJobs(root: string): ProjectJob[] {
    const local:ProjectJob[] = [...this.jobs.values()]
      .filter((job) => within(root, job.cwd) && within(root, join(job.cwd, job.outputPath)))
      .sort((a, b) => Number(jobActive(b)) - Number(jobActive(a)) || b.createdAt - a.createdAt)
      .slice(0, taskLimit)
      .map((job) => ({
        id: job.jobId,
        kind: job.kind,
        name: basename(job.outputPath),
        createdAt: job.createdAt,
        state: job.state,
        phase: job.error || job.phase,
        resume: !!job.origin && this.canResume(job.jobId),
        seedPath: job.origin && within(root, job.origin.seedPath) ? job.origin.seedPath : undefined,
        outputPath: job.state === 'succeeded' ? join(job.cwd, job.outputPath) : undefined,
      }))
    const known = new Set(local.map(job=>job.id))
    for (const item of this.archive.completed(root)) {
      if(known.has(item.id) || item.seed.kind==='audio') continue
      local.push({id:item.id,kind:item.seed.kind,name:basename(item.outputPath),createdAt:item.at,state:'succeeded',
        phase:'已保存',resume:false,seedPath:item.seedPath,outputPath:item.outputPath})
    }
    local.push(...this.transcripts.jobs(root))
    return local.sort((a,b)=>Number(jobActive(b))-Number(jobActive(a))||b.createdAt-a.createdAt).slice(0,taskLimit)
  }
  viewsForSession(sessionId: string, cwd: string) {
    return [...this.jobs.values()]
      .filter((job) => (job.linkedSessionId ?? job.sessionId) === sessionId && job.cwd === cwd)
      .map((job) => this.view(job))
  }
  private view(job: Job): MediaJobView {
    const { jobId, kind, state, phase, outputPath, references, createdAt, updatedAt, error, detail } = job
    const seedPath = job.origin && relative(job.cwd, job.origin.seedPath)
    const shape = job.origin && job.origin.seed.kind !== 'audio' && job.origin.seed.parameters.aspectRatio
    return {
      jobId,
      kind,
      state,
      phase,
      outputPath,
      references,
      createdAt,
      updatedAt,
      ...(seedPath ? { seedPath } : {}),
      ...(job.origin ? { model: job.origin.seed.model } : {}),
      ...(shape && shape !== 'auto' ? { aspectRatio: shape } : {}),
      ...(job.origin && this.canResume(jobId) ? { resumable: true } : {}),
      ...(error ? { error } : {}),
      ...(error && detail ? { detail } : {}),
    }
  }
  private async changed(job: Job) {
    job.updatedAt = Date.now()
    await this.persist()
    try {
      this.onChange?.(job.cwd, job.outputPath)
    } catch {
      /* Closing a window cannot interrupt the job. */
    }
    try {
      const seed = job.origin?.seed
      const params = seed?.parameters
      this.onObservation?.(job.cwd, job.linkedSessionId ?? job.sessionId, {
        jobId: job.jobId, kind: job.kind, state: job.state, phase: job.phase, outputPath: job.outputPath,
        ...(job.origin?.hash && { outputHash: job.origin.hash }),
        ...(seed && seed.kind !== 'audio' && params && { recipe: {
          model: seed.model, prompt: seed.prompt, ratio: seed.parameters.aspectRatio,
          size: seed.kind === 'image' ? seed.parameters.imageSize : seed.parameters.resolution,
          ...(seed.kind === 'video' && seed.parameters.durationSeconds > 0 && { seconds: seed.parameters.durationSeconds }),
          references: job.references.map((path,i) => ({ path, hash: seed.references[i]?.expectedHash }))
        } })
      })
    } catch { /* Observation must never gate a provider submission or download. */ }
    try {
      this.onSessionJob?.(job.linkedSessionId ?? job.sessionId, job.cwd, this.view(job))
    } catch {
      /* The workspace owns the job even after its conversation closes. */
    }
    for (const listener of this.listeners.get(job.sessionId) ?? []) {
      try {
        listener(this.view(job))
      } catch {
        /* A disconnected UI must not change a paid job's outcome. */
      }
    }
  }
  private persist() {
    // Other in-flight admissions may still be validating their reference files.
    const text = JSON.stringify(
      [...this.jobs.values()].filter((j) => j.origin || j.state !== 'preparing'),
      null,
      2
    )
    const next = this.writes
      .catch(() => {})
      .then(async () => {
        const tmp = join(this.directory, 'jobs-' + randomUUID() + '.tmp')
        await fs.writeFile(tmp, text, { mode: 0o600 })
        await fs.rename(tmp, join(this.directory, 'jobs.json'))
      })
    this.writes = next
    return next
  }
  /** The model is named before anything else sees the request: the default where the service offers it, else one it does. */
  private named<T extends object>(kind: MediaKind, input: T): T {
    if (kind === 'audio' || ('model' in input && input.model)) return input
    return { ...input, model: offeredDefault(kind, this.provider.capabilities().models) }
  }
  private submit(
    scope: MediaScope,
    kind: MediaKind,
    input: ImageInput | VideoInput | AudioInput,
    draft?: Draft,
    sequence?: { hashes: Record<string, string>; signal: AbortSignal }
  ): Promise<MediaJobView> {
    const fingerprint = createHash('sha256').update(JSON.stringify({ kind, input, draft })).digest('hex')
    const key = JSON.stringify([scope.sessionId, scope.turnId, input.requestId])
    const existing = [...this.jobs.values()].find(
      (j) => j.sessionId === scope.sessionId && j.turnId === scope.turnId && j.requestId === input.requestId
    )
    const pending = this.admissions.get(key)
    if ((existing && existing.fingerprint !== fingerprint) || (pending && pending.fingerprint !== fingerprint))
      return Promise.reject(new MediaError('相同 requestId 不能用于不同的生成参数'))
    if (pending) return pending.result
    if (existing) return Promise.resolve(this.view(existing))
    const result = this.admit(scope, kind, input, fingerprint, draft, sequence)
    this.admissions.set(key, { fingerprint, result })
    void result.finally(() => this.admissions.delete(key)).catch(() => {})
    return result
  }
  private async admit(
    scope: MediaScope,
    kind: MediaKind,
    input: ImageInput | VideoInput | AudioInput,
    fingerprint: string,
    draft?: Draft,
    sequence?: { hashes: Record<string, string>; signal: AbortSignal }
  ) {
    if (this.closing) throw new MediaError('客户端正在关闭')
    const cwd = await this.checkRoot(scope.cwd)
    await this.provider.ready?.()
    const caps = this.provider.capabilities()
    if (!caps[kind]) throw new MediaError('对应的生成服务尚未配置')
    const refs = await referencesFor(cwd, draft ? '' : input.prompt, input.references)
    const issue = inputIssue(kind, input, refs.map((r) => r.kind))
    if (issue) throw new MediaError(issue)
    const model = ('model' in input && input.model) || offeredDefault(kind, this.provider.capabilities().models)
    if (caps.models && !caps.models.includes(model)) throw new MediaError((mediaModel(model)?.label ?? model) + ' 未在当前生成服务启用')
    validateReferences(kind, refs, 'mode' in input ? input.mode : undefined, caps.referenceVideo, model)
    if (kind === 'video' && refs.length && !caps.references) throw new MediaError('参考视频的素材上传服务尚未配置')
    // Seed Audio takes the same picture sizes as Seedance.
    if (kind !== 'image' && refs.length) await this.provider.checkVideoReferences?.(refs)
    const target = await outputTarget(cwd, input.outputPath, kind)
    const targetRelative = relative(cwd, target)
    sequence?.signal.throwIfAborted()
    if (this.closing) throw new MediaError('客户端正在关闭')
    // A cooldown can start while the request is checking files. A queued
    // shot returns to the dispatcher without creating a seed or a task.
    const wait = this.cooldownUntil[kind] - Date.now()
    if (wait > 0) throw new SlotsFull(`生成服务限流，请在 ${Math.ceil(wait / 1000)} 秒后再提交`)
    // All admission decisions after filesystem awaits are synchronous with the reservation.
    if (
      [...this.jobs.values()].filter((j) => ['preparing', 'submitted', 'running'].includes(j.state)).length >=
      jobLimits.concurrentJobs
    )
      throw new SlotsFull('已有两个生成任务正在运行，请等待完成')
    if (this.remaining(scope, kind, !sequence) === 0)
      throw new MediaError('已达到本轮生成数量限制，请新发一条任务继续')
    const stem = (path: string) => path.slice(0, -extname(path).length)
    if (
      [...this.jobs.values()].some(
        (j) =>
          j.cwd === cwd &&
          (j.outputPath === targetRelative ||
            (kind === 'image' && j.kind === 'image' && stem(j.outputPath) === stem(targetRelative))) &&
          j.state !== 'failed'
      )
    )
      throw new MediaError('输出文件名已被另一个任务占用')
    const now = Date.now(),
      job: Job = {
        ...scope,
        jobId: randomUUID(),
        kind,
        videoChannel: kind === 'video' ? this.provider.videoChannel : undefined,
        requestId: input.requestId,
        fingerprint,
        state: 'preparing',
        phase: { image: '正在生成图片', video: '正在准备视频', audio: '正在生成音频' }[kind],
        outputPath: targetRelative,
        references: refs.map((r) => r.relativePath),
        createdAt: now,
        updatedAt: now,
      }
    this.jobs.set(job.jobId, job)
    try {
      const seed = draft?.seed ?? recipeFrom(kind, input, refs, target)
      if (sequence) {
        for (const ref of seed.references) {
          const hash = sequence.hashes[ref.path]
          if (!hash) throw new MediaError('参考路径已变化，请检查素材')
          ref.expectedHash = hash
        }
      }
      const path = draft?.path ?? join(dirname(target), seedName(seed))
      const prepare = async () => {
        if (!draft) await saveSeed(cwd, dirname(target), seed)
        const origin = await this.archive.prepare(cwd, path, seed, refs, job.jobId)
        sequence?.signal.throwIfAborted()
        await this.archive.claim(cwd, path, seed, job.jobId)
        job.origin = origin
        this.submittedSeeds.set(seed.seedId.toLowerCase(), job)
        await this.changed(job) // Durable reservation and reference snapshots precede billing.
      }
      if (draft)
        await prepare() // submitSeed already owns this seed ID.
      else await this.archive.withSeed(seed.seedId, prepare)
    } catch (error) {
      this.jobs.delete(job.jobId)
      this.sequences.kick()
      if (job.origin) {
        this.submittedSeeds.delete(job.origin.seed.seedId.toLowerCase())
        try {
          await this.persist()
        } finally {
          await this.archive.rollback(job.jobId)
        }
      }
      throw error
    }
    const task = (async () => {
      try {
        if (sequence?.signal.aborted) throw new MediaError('已停止，未向供应商提交')
        if (kind === 'image') {
          const result = await this.provider.image(input as ImageInput, refs)
          const extension = result.mime === 'image/jpeg' ? '.jpg' : result.mime === 'image/webp' ? '.webp' : '.png'
          if (extname(job.outputPath).toLowerCase() !== extension)
            job.outputPath = job.outputPath.slice(0, -extname(job.outputPath).length) + extension
          const actual = await outputTarget(cwd, job.outputPath, 'image')
          await this.publish(job, actual, result.data)
          job.state = 'succeeded'
          job.phase = '图片已保存到工作目录'
          await this.changed(job)
        } else if (kind === 'audio') {
          if (!this.provider.audio) throw new MediaError('音频生成需要使用生成服务，请先配置服务地址')
          const result = await this.provider.audio(input as AudioInput, refs, (phase) => {
            job.phase = phase
            void this.changed(job).catch(() => {})
          })
          await this.publish(job, await outputTarget(cwd, job.outputPath, 'audio'), result.data)
          job.state = 'succeeded'
          job.phase = '音频已保存到工作目录'
          if ((input as AudioInput).subtitles) {
            const path = job.outputPath.slice(0, -extname(job.outputPath).length) + '.srt'
            job.phase += await outputTarget(cwd, path, 'subtitle')
              .then((target) => { if (!result.subtitles) throw Error(); return writeExclusive(cwd, target, result.subtitles) })
              .then(() => '，字幕已另存', () => '，字幕未能保存')
          }
          await this.changed(job)
        } else {
          job.providerId = await this.provider.video(input as VideoInput, refs, (phase) => {
            job.phase = phase
            void this.changed(job).catch(() => {})
          })
          job.state = 'submitted'
          job.phase = '视频已提交，等待生成'
          await this.changed(job)
          await this.poll(job)
        }
      } catch (error) {
        if (this.closing && job.providerId) return
        if (error instanceof SubmissionLimited)
          this.cooldownUntil[kind] = Math.max(this.cooldownUntil[kind], Date.now() + error.delayMs)
        job.state = job.providerId || (error instanceof MediaError && error.uncertain) ? 'interrupted' : 'failed'
        job.error = error instanceof MediaError ? error.message : '生成服务处理失败；不会自动重新提交'
        job.detail = error instanceof MediaError ? error.detail : undefined
        job.phase = job.providerId
          ? '远端任务保留，可继续查询'
          : job.state === 'interrupted'
            ? '提交结果未确认，请勿重复生成'
            : error instanceof SubmissionLimited ? '限流，未重复提交' : '生成未完成'
        await this.changed(job)
      }
    })()
    this.track(job, task)
    return this.view(job)
  }
  private async publish(job: Job, path: string, bytes: Uint8Array) {
    if (!job.origin) return writeExclusive(job.cwd, path, bytes)
    const hash = digest(bytes)
    Object.assign(job.origin, { hash, outputPath: path })
    job.phase = '正在保存成品'
    await this.changed(job)
    await writeExclusive(job.cwd, path, bytes)
    await this.archive.complete(job.origin, path, hash)
  }
  private async poll(job: Job) {
    if (job.origin?.hash && (await this.archive.recover(job.origin).catch(() => false))) {
      job.state = 'succeeded'
      job.phase = '已恢复本地成品'
      job.error = job.detail = undefined
      await this.changed(job)
      return
    }
    // The project may have been moved, replaced or edited while the app was closed.
    // Do not download into an occupied path. Check again before publishing.
    await outputTarget(job.cwd, job.outputPath, 'video', false)
    const result = await fetchVideoResult(
      this.provider,
      job.providerId!,
      job.videoChannel ?? legacyVideoChannel,
      this.shutdown.signal,
      async (phase) => {
        if (job.state === 'running' && job.phase === phase) return
        job.state = 'running'
        job.phase = phase
        job.error = job.detail = undefined
        await this.changed(job)
      },
      this.options.pollMs
    )
    if (this.closing) return
    if (!result.data) {
      job.state = 'failed'
      job.phase = '视频生成失败'
      job.error = result.reason ?? '供应商未完成该任务'
      job.detail = result.detail
    } else {
      const target = await outputTarget(job.cwd, job.outputPath, 'video')
      await this.publish(job, target, result.data)
      job.state = 'succeeded'
      job.phase = '视频已保存到工作目录' + await this.saveLastFrame(job, result.lastFrameUrl)
      job.error = job.detail = undefined
    }
    await this.changed(job)
  }
  /** The film is already delivered. A missing extra picture is reported, never turned into a failed job. */
  private async saveLastFrame(job: Job, url?: string) {
    const seed = job.origin?.seed
    if (seed?.kind !== 'video' || !seed.parameters.returnLastFrame) return ''
    try {
      if (!url || !this.provider.downloadImage) throw Error()
      const image = await this.provider.downloadImage(url, this.shutdown.signal)
      const path = job.outputPath.slice(0, -extname(job.outputPath).length) + '-尾帧' + (image.mime === 'image/jpeg' ? '.jpg' : image.mime === 'image/webp' ? '.webp' : '.png')
      await writeExclusive(job.cwd, await outputTarget(job.cwd, path, 'image'), image.data)
      return '，尾帧已另存'
    } catch { return '，尾帧未能保存' }
  }
  private async status(scope: MediaScope, id: string, waitSeconds: number) {
    const job = this.jobs.get(id)
    if (
      !job ||
      (job.sessionId !== scope.sessionId && job.linkedSessionId !== scope.sessionId) ||
      job.cwd !== scope.cwd
    )
      throw new MediaError('此会话没有该媒体任务')
    if (!this.closing && this.canResume(id) && !this.tasks.has(id)) {
      this.queueRecovery(job)
      this.drainRecovery()
      this.sequences.kick()
    }
    const task = this.tasks.get(id)
    if (task && waitSeconds) {
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          task,
          new Promise((resolve) => {
            timer = setTimeout(resolve, waitSeconds * 1000)
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return this.view(job)
  }
  async settle() {
    do {
      await this.sequences.settle()
      if (!this.tasks.size) break
      await Promise.allSettled([...this.tasks.values()])
    } while (true)
    await this.writes
  }
  async dispose() {
    this.closing = true
    this.recoveryQueue.clear()
    this.shutdown.abort()
    this.listeners.clear()
    await this.sequences?.close()
    await this.writes
    this.archive.close()
  }
}
