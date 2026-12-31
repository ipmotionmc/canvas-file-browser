import { ProjectArchive } from './projectArchive'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import { SeedUsage } from './seedUsage'
import {
  seedSchema,
  draftContent,
  encodeSeed,
  hashPattern,
  invalidSeed,
  isSeed,
  parseSeed,
  seedCard,
  generationRefs,
  seedLimit,
  seedName,
  type Seed,
  type Provenance,
} from '@core/seed'
import type { Entry } from '@core/types'
import { defaultModel, defaultRatio, type MediaKind } from '@core/mediaModels'
import type { MediaJobView } from '@core/media'
import { MediaError, referencesFor, within, writeExclusive } from './files'
import type { AudioInput, ImageInput, VideoInput, MediaReference } from './contracts'

export const digest = (data: Uint8Array | string) => 'sha256:' + createHash('sha256').update(data).digest('hex')
export async function fileHash(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return 'sha256:' + hash.digest('hex')
}
async function checked(root: string, path: string) {
  if (!within(root, path) || (await fs.realpath(path)) !== path) throw new MediaError('请选择工作区内的真实路径')
  return path
}
async function readSeedFile(root: string, path: string) {
  await checked(root, path)
  const stat = await fs.stat(path, { bigint: true })
  if (!stat.isFile() || !path.toLowerCase().endsWith('.seed.json') || stat.size > seedLimit)
    throw new MediaError('提示词记录无效或过大')
  const seed = parseSeed(await fs.readFile(path, 'utf8'))
  // Birth time distinguishes new files that reuse a deleted inode.
  return { seed, fileKey: [stat.dev, stat.ino, stat.birthtimeNs].join(':') }
}
export async function readSeed(root: string, path: string) {
  return (await readSeedFile(root, path)).seed
}
export async function saveSeed(root: string, dir: string, raw: Seed) {
  const seed = seedSchema.parse(raw)
  await checked(root, dir)
  const target = join(dir, seedName(seed))
  await writeExclusive(root, target, Buffer.from(encodeSeed(seed)))
  return target
}
export function recipeFrom(kind: MediaKind, input: ImageInput | VideoInput | AudioInput, refs: MediaReference[], target: string) {
  const common = {
    format: 'canvas-file-browser/media-seed',
    version: 1,
    seedId: randomUUID(),
    prompt: input.prompt,
    outputName: basename(target),
    references: refs.map((r) => ({ path: r.relativePath.split('\\').join('/'), kind: r.kind })),
  }
  if (kind === 'audio') {
    const { speechRate, loudness, pitch, subtitles } = input as AudioInput
    return seedSchema.parse({ ...common, kind, model: defaultModel.audio,
      parameters: { speechRate, loudness, pitch, ...(subtitles && { subtitles: true }) } })
  }
  const visual = input as ImageInput | VideoInput
  return seedSchema.parse(visualRecipe(visual, common, visual.aspectRatio ?? ('mode' in visual ? defaultRatio(visual.model ?? defaultModel.video, visual.mode) : '16:9')))
}
function visualRecipe(input: ImageInput | VideoInput, common: object, aspectRatio: string) {
  return (
    'mode' in input
      ? {
          ...common,
          kind: 'video',
          model: input.model ?? defaultModel.video,
          parameters: {
            mode: input.mode,
            aspectRatio,
            resolution: input.resolution ?? '720p',
            durationSeconds: input.durationSeconds,
            generateAudio: input.generateAudio ?? true,
            ...(input.returnLastFrame && { returnLastFrame: true }),
          },
        }
      : {
          ...common,
          kind: 'image',
          model: input.model ?? defaultModel.image,
          parameters: { aspectRatio, imageSize: input.imageSize ?? '1K', ...(input.quality && { quality: input.quality }),
            ...(input.thinking && { thinking: true }), ...(input.search && { search: true }) },
        }
  )
}
export const originSchema = z.strictObject({
  id: z.uuid(),
  cwd: z.string(),
  seedPath: z.string(),
  seedHash: z.string().regex(hashPattern),
  seed: seedSchema,
  at: z.number(),
  manual: z.boolean(),
  outputPath: z.string(),
  hash: z.string().regex(hashPattern).optional(),
  stamp: z.string().optional(),
})
export type Origin = z.infer<typeof originSchema>
type Job = MediaJobView & { cwd: string; providerId?: string; origin?: Origin }
const stamp = async (path: string) => {
  const s = await fs.stat(path)
  return [s.dev, s.ino, s.size, s.mtimeMs].join(':')
}

export class SeedArchive {
  // Serialize only the short admission/write phase. Never hold this while a provider runs.
  private usage!: SeedUsage
  private projects = new ProjectArchive()
  private homes=new WeakMap<Origin,string>()
  private openedProjects=new Set<string>()
  private mutations = new Map<string, Promise<void>>()
  async withSeed<T>(seedId: string, action: () => Promise<T>): Promise<T> {
    seedId = seedId.toLowerCase()
    const previous = this.mutations.get(seedId)
    let release!: () => void
    const turn = new Promise<void>((resolve) => {
      release = resolve
    })
    this.mutations.set(seedId, turn)
    await previous
    try {
      return await action()
    } finally {
      if (this.mutations.get(seedId) === turn) this.mutations.delete(seedId)
      release()
    }
  }
  async updateDraft(root: string, path: string, expected: Seed, next: Seed) {
    await checked(root, path)
    const before = await fs.stat(path, { bigint: true })
    const { seed: current, fileKey } = await readSeedFile(root, path)
    if (this.used(root, current.seedId, fileKey)) throw new MediaError('这个节点已经生成过，请用「重新生成」')
    return this.replaceFile(root, path, before, draftContent(current, expected, next, basename(path)))
  }
  /** A failed attempt keeps its place and name but takes a new identity, so it can be submitted again.
   * The rename also gives it a new file key. The caller has checked that the attempt failed. */
  async renew(root: string, path: string, expected: Seed, next: Seed) {
    await checked(root, path)
    const before = await fs.stat(path, { bigint: true })
    const { seed: current } = await readSeedFile(root, path)
    if (next.seedId === current.seedId || this.used(root, next.seedId, ''))
      throw new MediaError('这个节点已经生成过，请用「重新生成」')
    draftContent(current, expected, { ...next, seedId: current.seedId }, basename(path))
    return this.replaceFile(root, path, before, encodeSeed(next))
  }
  private async replaceFile(root: string, path: string, before: { mode: bigint; ino: bigint; dev: bigint; ctimeNs: bigint }, content: string) {
    const tmp = join(dirname(path), '.seed-' + randomUUID() + '.tmp')
    const handle = await fs.open(tmp, 'wx', Number(before.mode & 0o777n))
    try {
      try {
        await handle.writeFile(content)
      } finally {
        await handle.close()
      }
      await checked(root, path)
      const latest = await fs.stat(path, { bigint: true })
      if (latest.ino !== before.ino || latest.dev !== before.dev || latest.ctimeNs !== before.ctimeNs)
        throw new MediaError('提示词已在别处修改，请重新打开')
      await fs.rename(tmp, path)
      return path
    } finally {
      await fs.unlink(tmp).catch(() => {})
    }
  }
  private readonly usedIds = new Set<string>()
  private used(root:string,id: string, fileKey: string) {
    return this.projects.used(root,id) || this.usedIds.has(id.toLowerCase()) || this.submitted(id.toLowerCase()) || this.usage.has(id, fileKey)
  }
  async checkDraft(root: string, path: string, expected: Seed) {
    const { seed, fileKey } = await readSeedFile(root, path)
    if (encodeSeed(seed) !== encodeSeed(expected)) throw new MediaError('提示词已修改，请重新打开')
    if (this.used(root, seed.seedId, fileKey)) throw new MediaError('这个节点已经生成过，请用「重新生成」')
    return { seed, fileKey }
  }
  async claim(root: string, path: string, seed: Seed, id: string) {
    // Revalidate after slow reference snapshots, immediately before reserving.
    const { fileKey } = await this.checkDraft(root, path, seed)
    this.usage.claim(seed.seedId, fileKey, id)
    try { await this.projects.claim(root,seed.seedId,id) }
    catch(error) { this.usage.rollback(id); throw error }
  }
  async rollback(id: string) {
    await this.projects.rollback(id)
    this.usage.rollback(id)
  }
  close() {
    this.usage?.close()
  }
  private entries = new Map<string, Origin>()
  private byHash = new Map<string, Set<Origin>>()
  private byStamp = new Map<string, Origin>()
  private index(item: Origin) {
    this.usedIds.add(item.seed.seedId.toLowerCase())
    this.entries.set(item.cwd + '/' + item.id, item)
    if (!item.hash) return
    if (item.stamp && (this.byStamp.get(item.stamp)?.at ?? -1) <= item.at) this.byStamp.set(item.stamp, item)
    const matches = this.byHash.get(item.hash) ?? new Set()
    matches.add(item)
    this.byHash.set(item.hash, matches)
  }
  constructor(
    private directory: string,
    private submitted: (id: string) => boolean = () => false
  ) {}
  async initialize() {
    await fs.mkdir(join(this.directory, 'records'), { recursive: true, mode: 0o700 })
    await fs.mkdir(join(this.directory, 'references'), { recursive: true, mode: 0o700 })
    this.usage = new SeedUsage(this.directory)
    for (const name of await fs.readdir(join(this.directory, 'records'))) {
      if (!name.endsWith('.json')) continue
      try {
        const item = originSchema.parse(JSON.parse(await fs.readFile(join(this.directory, 'records', name), 'utf8')))
        this.index(item)
      } catch {
        console.warn('跳过无法读取的生成来源记录', name)
      }
    }
  }
  private publishProject(root:string,item:Origin) {
    return this.projects.publish(root,item,(hash,path)=>this.snapshotPath(hash,path),fileHash)
  }
  async openProject(root:string) {
    if(this.openedProjects.has(root)) return
    const old=[...this.entries.values()].filter(r=>!this.homes.has(r) && within(root,r.cwd))
    await this.projects.open(root,async raw=>{
      const item=originSchema.parse(raw)
      if(this.entries.has(item.cwd+'/'+item.id)) return
      // Inode/mtime are local hints. Only associate a copied file after checking its contents.
      try {
        const path=await checked(root,item.outputPath)
        const stat=await fs.stat(path)
        if(stat.isFile() && item.hash) {
          const key=[stat.dev,stat.ino,stat.size,stat.mtimeMs].join(':')
          const version=key+':'+stat.ctimeMs
          if(this.usage.verified(version,item.hash) || await fileHash(path)===item.hash) {
            item.stamp=key
            this.usage.remember(version,item.hash)
          }
        }
      } catch { /* Missing or renamed: history remains available by hash. */ }
      this.homes.set(item,root)
      this.index(item)
    })
    for(const item of old) if(item.hash) {
      try {await this.publishProject(root,item)}
      catch {console.warn('旧生成记录未能迁移，已保留本机原件',item.id)}
    }
    this.openedProjects.add(root)
  }
  private snapshotPath(hash: string, path: string) {
    if (!hashPattern.test(hash)) throw new MediaError('快照指纹无效')
    return join(this.directory, 'references', hash.slice(7) + extname(path).toLowerCase())
  }
  async prepare(cwd: string, seedPath: string, seed: Seed, refs: MediaReference[], id: string, manual = false) {
    if (refs.length !== seed.references.length) throw new MediaError('参考素材重复或缺失')
    const copy = structuredClone(seed)
    for (const [i, ref] of refs.entries()) {
      const original = copy.references[i]
      if (original.kind !== ref.kind || resolve(cwd, original.path) !== ref.path)
        throw new MediaError('参考素材类型或路径已变化')
      const data = await fs.readFile(ref.path),
        hash = digest(data)
      if (data.length !== ref.bytes || (original.expectedHash && original.expectedHash !== hash))
        throw new MediaError('参考素材内容已变化，请重新选择')
      original.expectedHash = hash
      const target = this.snapshotPath(hash, original.path)
      if (!(await fs.stat(target).catch(() => null))) {
        try {
          await writeExclusive(this.directory, target, data)
        } catch (error) {
          if (!(await fs.stat(target).catch(() => null))) throw error
        }
      }
      if ((await fileHash(target)) !== hash) throw new MediaError('参考快照校验失败')
      if (original.purpose) ref.purpose = original.purpose
      ref.path = target
    }
    const origin: Origin = {
      id,
      cwd,
      seedPath,
      seedHash: digest(encodeSeed(seed)),
      seed: copy,
      at: Date.now(),
      manual,
      outputPath: join(dirname(seedPath), seed.outputName),
    }
    return origin
  }
  async complete(origin: Origin, outputPath: string, hash: string) {
    const item = { ...origin, outputPath, hash, stamp: await stamp(outputPath) }
    const root=this.projects.root(item.cwd)
    if(root) {
      await this.publishProject(root,item)
      this.homes.set(item,root)
    }
    else await writeExclusive(
      this.directory,
      join(this.directory, 'records', item.id + '.json'),
      Buffer.from(JSON.stringify(item))
    )
    this.index(item)
  }
  async recover(origin: Origin) {
    if (!origin.hash) return false
    if (this.entries.has(origin.cwd + '/' + origin.id)) return true
    const path = await checked(origin.cwd, origin.outputPath)
    if ((await fileHash(path)) !== origin.hash) return false
    await this.complete(origin, path, origin.hash)
    return true
  }
  attach(root: string, path: string, expected: Seed) {
    return this.withSeed(expected.seedId, () => this.attachResult(root, path, expected))
  }
  private async attachResult(root: string, path: string, expected: Seed) {
    const seed = await readSeed(root, path)
    if (encodeSeed(seed) !== encodeSeed(expected)) throw new MediaError('提示词已修改，请重新打开')
    const output = await checked(root, join(dirname(path), seed.outputName))
    const stat = await fs.stat(output)
    if (!stat.isFile() || !stat.size) throw new MediaError('未找到完整成品')
    const hash = await fileHash(output)
    if (
      [...this.entries.values()].some(
        (r) => r.seedPath === path && r.hash === hash && r.seedHash === digest(encodeSeed(seed))
      )
    )
      return
    await this.checkDraft(root, path, seed)
    const refs = await referencesFor(
      root,
      '',
      seed.references.map((r) => r.path)
    )
    const origin = await this.prepare(root, path, seed, refs, randomUUID(), true)
    await this.claim(root, path, seed, origin.id)
    try {
      await this.complete(origin, output, hash)
    } catch (error) {
      await this.rollback(origin.id)
      throw error
    }
  }
  completed(root:string) {
    return [...this.entries.values()].filter(item=>item.hash && !item.manual && within(root,item.cwd))
  }
  async history(root: string, path: string) {
    await checked(root, path)
    if (!(await fs.stat(path)).isFile()) throw new MediaError('请选择文件')
    const hash = await fileHash(path)
    const records: Provenance[] = []
    for (const r of this.byHash.get(hash) ?? [])
      if (within(root, r.cwd))
        records.push({
          id: r.id,
          manual: r.manual,
          seed: r.seed,
          at: r.at,
          outputName: basename(r.outputPath),
          base: relative(root, r.cwd).replaceAll('\\', '/'),
        })
    return { hash, records: records.sort((a, b) => b.at - a.at) }
  }
  async snapshot(root: string, id: string, index: number) {
    const r = [...this.entries.values()].find(item=>item.id===id && within(root,item.cwd))
    const ref = r?.seed.references[index]
    if (!r || !within(root, r.cwd) || !ref?.expectedHash) throw new MediaError('快照不可用')
    const hash=ref.expectedHash
    const home=this.homes.get(r)
    const data = home ? await this.projects.snapshot(home,hash,ref.path) : await fs.readFile(this.snapshotPath(hash,ref.path))
    if (digest(data) !== ref.expectedHash) throw new MediaError('快照校验失败')
    return data
  }
  async cards(root: string, entries: Entry[], jobs: Job[], metadata?: Map<string,import('@core/projectSearch').Recipe[]>) {
    // Local stat identity survives a rename or deletion of the paired seed.
    // No file reads or history scans on the directory-listing path.
    for (const entry of entries) {
      if (entry.kind !== 'file') continue
      const key = [entry.id.replace('-', ':'), entry.size, entry.mtime].join(':')
      const origin = this.byStamp.get(key)
      if (origin && within(root, origin.cwd) && origin.seed.kind === entry.fileType) {
        if (metadata) {
          const records = origin.hash ? [...(this.byHash.get(origin.hash) ?? [])] : [origin]
          metadata.set(entry.path, records.filter(r => within(root,r.cwd)).map(r=>r.seed))
        }
        const refs = generationRefs(origin.seed.references, relative(root, origin.cwd).replaceAll('\\', '/'))
        if (refs) entry.generationRefs = refs
      }
    }
    const pending = entries.filter(isSeed)
    if (!pending.length) return entries
    const byPath = new Map(entries.map((e) => [e.path, e]))
    const byId = new Map(entries.map((e) => [e.id, e]))
    const states = new Map(jobs.filter((j) => j.origin && within(root, j.cwd)).map((j) => [j.origin!.seedHash, j]))
    const completed = new Map([...this.entries.values()].filter((r) => within(root, r.cwd)).map((r) => [r.seedHash, r]))
    const recipes = new Map<string, { file: Entry; seed: Seed; fileKey: string }[]>()
    const worker = async () => {
      for (let file = pending.pop(); file; file = pending.pop()) {
        try {
          const { seed, fileKey } = await readSeedFile(root, file.path)
          const hash = digest(encodeSeed(seed))
          const list = recipes.get(hash) ?? []
          list.push({ file, seed, fileKey })
          recipes.set(hash, list)
        } catch {
          file.seed = invalidSeed
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker))
    // An unchanged recipe can follow a rename. Never give a duplicate the original's output.
    for (const [hash, files] of recipes) {
      const job = states.get(hash),
        record = completed.get(hash)
      const origin = job?.origin ?? record
      for (const { file, seed, fileKey } of files) {
        const owns =
          origin &&
          (origin.seedPath === file.path ||
            (files.length === 1 && !byPath.has(origin.seedPath) &&
              (dirname(origin.seedPath) === dirname(file.path) || this.usage.matches(fileKey, origin.id))))
        const base = owns && job ? relative(root, job.cwd).replaceAll('\\', '/') : ''
        metadata?.set(file.path,[seed])
        file.seed = seedCard(seed, base)
        if (this.used(root, seed.seedId, fileKey)) Object.assign(file.seed, { state: 'used', phase: '已生成过' })
        if (!owns) continue
        if (job)
          Object.assign(file.seed, {
            state: job.state,
            phase: job.error ?? job.phase,
            jobId: job.jobId,
            createdAt: job.createdAt,
            resume: job.state === 'interrupted' && !!job.providerId,
          })
        if (!record?.stamp) continue
        const [dev, ino] = record.stamp.split(':')
        const result = byId.get(dev + '-' + ino) ?? byPath.get(record.outputPath)
        if (!result || result.kind !== 'file' || result.fileType !== seed.kind) continue
        // Local entries carry the same stat data as the archive. Other sources may use opaque IDs.
        const current = /^\d+-\d+$/.test(result.id)
          ? [result.id.replace('-', ':'), result.size, result.mtime].join(':')
          : await stamp(result.path).catch(() => '')
        if (record.stamp === current) {
          file.seed.result = result.name
          const refs = generationRefs(record.seed.references, relative(root, record.cwd).replaceAll('\\', '/'))
          if (refs) result.generationRefs = refs
          if (record.manual) Object.assign(file.seed, { state: 'linked', phase: '已关联' })
          else if(!job) Object.assign(file.seed,{state:'succeeded',phase:'已保存',createdAt:record.at})
        }
      }
    }
    return entries
  }
}
