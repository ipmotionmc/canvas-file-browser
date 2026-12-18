import type { MediaObjects } from './objects'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { seedSchema } from '@core/seed'
import type { GenerationProvider } from '../../src/main/media/providers/contracts'
import { MediaService } from '../../src/main/media/service'
import { MediaError, within } from '../../src/main/media/files'
import { saveSeed } from '../../src/main/media/seeds'
import { Storage } from './storage'
import { activeStates } from './generations'

type Draft = { progress?: (phase: string) => void } & NonNullable<ReturnType<Storage['reserveGeneration']>>
export interface WorkspaceMediaOptions {
  directory: string
  provider: GenerationProvider
  pollMs?: number
}

// One private directory per reservation. Only declared tenant-owned inputs are
// materialized. The original service retains all billing and recovery decisions.
export class WorkspaceMedia {
  private running = new Map<string, Promise<void>>()
  constructor(
    private db: DatabaseSync,
    private options: WorkspaceMediaOptions,
    private objects?: MediaObjects
  ) {}

  capabilities() {
    return this.options.provider.capabilities()
  }

  recover() {
    const jobs = this.db.prepare(`SELECT tenant,id FROM generations WHERE state IN ${activeStates}`).all()
    for (const row of jobs) this.start(new Storage(this.db, String(row.tenant), this.objects), String(row.id))
  }

  async submit(store: Storage, path: string, raw: unknown) {
    await this.admit(store, path, raw)
    return true
  }

  private async admit(store: Storage, path: string, raw: unknown, progress?: Draft['progress']) {
    const seed = seedSchema.parse(raw)
    const caps = this.capabilities()
    if (seed.kind === 'audio' || !caps[seed.kind]) throw Error('生成服务尚未配置')
    if (seed.kind === 'video' && seed.references.length && !caps.references)
      throw Error('参考视频的素材上传服务尚未配置')
    const draft = store.reserveGeneration(path, seed, await store.prepareReferences(path, seed))
    if (!draft) return
    // Wait only until validation and durable admission, never for a paid result.
    await new Promise<void>((resolve, reject) =>
      this.start(store, draft.id, { ...draft, progress }, resolve, reject)
    )
    return draft.id
  }

  async generate(store: Storage, dir: string, seed: import('@core/seed').Seed, progress?: Draft['progress']) {
    const path = store.saveSeed(dir, seed)
    const job = await this.admit(store, path, seed, progress)
    if (!job) throw Error('无法读取生成任务')
    await this.running.get(job)
    const output = store.generatedFile(job)
    if (!output) throw Error('未取得成品，请在画布查看原任务状态')
    return output
  }

  resume(store: Storage, raw: unknown) {
    const id = z.uuid().parse(raw)
    if (this.running.has(id)) throw Error('任务状态正在保存，请稍后重试')
    store.resumeGeneration(id)
    this.start(store, id)
  }

  async settle() {
    await Promise.allSettled(this.running.values())
  }

  private start(
    store: Storage,
    id: string,
    draft?: Draft,
    accept?: () => void,
    reject?: (error: Error) => void
  ) {
    if (this.running.has(id)) return
    const task = this.run(store, id, draft, accept, reject)
      .catch(() => {
        reject?.(new Error('任务状态保存失败，请检查工作区'))
      })
      .finally(() => this.running.delete(id))
    this.running.set(id, task)
  }

  private async run(
    store: Storage,
    id: string,
    draft?: Draft,
    accept?: () => void,
    reject?: (error: Error) => void
  ) {
    const dir = join(this.options.directory, z.uuid().parse(id))
    const service = new MediaService(join(dir, 'state'), this.options.provider, {
      pollMs: this.options.pollMs,
    })
    let admitted = !draft,
      cleanup = false
    try {
      if (draft) {
        await mkdir(this.options.directory, { recursive: true, mode: 0o700 })
        await mkdir(dir, { mode: 0o700 })
        await mkdir(join(dir, 'project', '_out'), { recursive: true, mode: 0o700 })
      }
      const root = await realpath(join(dir, 'project'))
      await service.initialize()
      service.onSessionJob = (_, __, job) => {
        if (['preparing', 'submitted', 'running'].includes(job.state)) {
          store.generationState(id, job.state, job.phase)
          if (job.phase) draft?.progress?.(job.phase)
        }
      }
      if (draft) {
        for (const ref of draft.refs) {
          const file = join(root, ref.path)
          if (!within(root, file)) throw Error('参考素材路径无效')
          await mkdir(dirname(file), { recursive: true, mode: 0o700 })
          await writeFile(file, ref.bytes, { flag: 'wx', mode: 0o600 })
        }
        draft.refs.length = 0
        const path = await saveSeed(root, join(root, '_out'), draft.seed)
        await service.submitSeed(root, path, draft.seed, id)
        admitted = true
        accept?.()
      } else {
        // Recovery may only poll an existing job or publish a finished file.
        const job = service.viewsForSession(id, root)[0]
        if (job && service.canResume(job.jobId)) await service.resume(root, job.jobId)
      }
      await service.settle()
      const job = service.viewsForSession(id, root)[0]
      if (!job) {
        store.generationState(id, 'interrupted', '生成状态未确认，请核对供应商记录')
        cleanup = true
        return
      }
      if (job.state === 'succeeded') {
        const path = join(root, job.outputPath)
        const { records } = await service.archive.history(root, path)
        const record = records[0]
        const refs = await Promise.all(
          record.seed.references.map((_, i) => service.archive.snapshot(root, record.id, i))
        )
        await store.publishMedia(id, basename(path), await readFile(path), record.seed, refs)
        cleanup = true
      } else {
        const resume = service.canResume(job.jobId)
        store.generationState(id, job.state, job.error ?? job.phase, resume)
        cleanup = !resume
      }
    } catch (error) {
      if (!admitted) {
        store.releaseDraft(id)
        cleanup = true
        reject?.(error instanceof MediaError ? error : new Error('请检查参考文件及工作区配置，尚未提交生成'))
      } else {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          store.generationState(id, 'interrupted', '缺少原任务数据，请核对供应商记录')
        else store.generationState(id, 'interrupted', '请恢复原任务，检查工作区容量及成品状态', true)
      }
    } finally {
      await service.dispose()
      if (cleanup) await rm(dir, { recursive: true, force: true })
    }
  }
}
