import { z } from 'zod'
import type { MediaJobView } from './media'
import type { Entry } from './types'
import { AUTO_DURATION, audioReferenceIssue, defaultModel, durationLabel, modelIds, modelIssue, maxVideoSeconds, minVideoSeconds, modelQualities, modelRatios, modelReferenceIssue, modelSizes, mostReferences, priceKey } from './mediaModels'
import type { MediaWork } from './mediaPrice'

export const seedSuffix = '.seed.json'
export const seedFormat = 'canvas-file-browser/media-seed'
export const seedLimit = 128 * 1024
/** Concrete shapes. "auto" has no known shape until the file exists. */
export const ratios = modelRatios.image.filter((r) => r !== 'auto')
export const kindLabel = { image: '图片', video: '视频', audio: '音频' }
/** The name people see. The suffix only marks the file as an unfinished node. */
export const nodeTitle = (name: string) => name.replace(/\.seed\.json$/i, '')
export const isSeed = (e: Entry) => e.kind === 'file' && e.name.toLowerCase().endsWith(seedSuffix)
export const hashPattern = /^sha256:[0-9a-f]{64}$/
const ref = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^[^\\:\x00-\x1f]+$/)
    .refine((p) => p.split('/').every((s) => s && s !== '.' && s !== '..')),
  kind: z.enum(['image', 'video', 'audio']),
  purpose: z.string().trim().min(1).max(80).optional(),
  expectedHash: z.string().regex(hashPattern).optional(),
})
const name = z
  .string()
  .max(255)
  .regex(/^(?![.])[^/\\:\x00-\x1f]+$/)
// Same-directory lookup only. A row number is meaningful only at its exact CSV revision.
const board = { table: name.regex(/\.(csv|tsv)$/i), tableId: z.string().min(1).max(255).optional() }
const revision = z.string().regex(/^(?:sha256:)?[a-f0-9]{64}$/)
export const shotLinkSchema = z.union([
  z.strictObject({
    ...board,
    cells: z
      .array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]))
      .min(1)
      .max(200),
    revision,
  }),
  z.strictObject({ ...board, shot: z.string().trim().min(1).max(255) }),
  z.strictObject({ ...board, row: z.number().int().nonnegative(), revision }),
])
export type ShotLink = z.infer<typeof shotLinkSchema>
const common = {
  format: z.literal(seedFormat),
  version: z.literal(1),
  seedId: z.uuid(),
  tableSource: shotLinkSchema.optional(),
  prompt: z
    .string()
    .max(12000)
    .refine((s) => !!s.trim()),
  references: z.array(ref).max(mostReferences.video),
}
export const seedSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...common,
      kind: z.literal('image'),
      model: z.enum(modelIds('image')),
      references: z.array(ref.extend({ kind: z.literal('image') })).max(mostReferences.image),
      // Later options are optional and never defaulted, so the encoding of an existing seed does not change.
      parameters: z.strictObject({
        aspectRatio: z.enum(modelRatios.image),
        imageSize: z.enum(modelSizes.image),
        quality: z.enum(modelQualities).optional(),
        thinking: z.literal(true).optional(),
        search: z.literal(true).optional(),
      }),
      outputName: name.regex(/\.(png|jpe?g|webp)$/i),
    }),
    z.strictObject({
      ...common,
      kind: z.literal('video'),
      model: z.enum(modelIds('video')),
      parameters: z.strictObject({
        aspectRatio: z.enum(modelRatios.video),
        resolution: z.enum(modelSizes.video),
        // frames: the first reference opens the shot, an optional second one ends it.
        mode: z.enum(['text', 'reference', 'frames']),
        durationSeconds: z.union([z.literal(AUTO_DURATION), z.number().int().min(minVideoSeconds).max(maxVideoSeconds)]),
        generateAudio: z.boolean(),
        returnLastFrame: z.literal(true).optional(),
      }),
      outputName: name.regex(/\.mp4$/i),
    }),
    z.strictObject({
      ...common,
      kind: z.literal('audio'),
      // unconfigured: a draft made before audio generation, only for linking an existing recording.
      model: z.enum(['unconfigured', ...modelIds('audio')]),
      parameters: z.strictObject({
        durationSeconds: z.number().positive().optional(),
        speechRate: z.number().int().min(-50).max(100).optional(),
        loudness: z.number().int().min(-50).max(100).optional(),
        pitch: z.number().int().min(-12).max(12).optional(),
        subtitles: z.literal(true).optional(),
      }),
      outputName: name.regex(/\.(wav|mp3|m4a)$/i),
    }),
  ])
  .refine(
    (s) =>
      new Set(s.references.map((r) => r.path)).size === s.references.length &&
      (s.kind !== 'video' ||
        !modelReferenceIssue(s.model, s.parameters.mode, s.references.map((r) => r.kind)))
  )
  .refine((s) => s.kind !== 'audio' || (s.model === 'unconfigured' ? !!s.parameters.durationSeconds :
    /\.(mp3|wav)$/i.test(s.outputName) && !audioReferenceIssue(s.references.map((r) => r.kind))))
  .refine((s) => s.kind === 'audio' || !modelIssue(s.model, {
    ratio: s.parameters.aspectRatio,
    ...(s.kind === 'image' ? { size: s.parameters.imageSize, quality: s.parameters.quality, thinking: s.parameters.thinking, search: s.parameters.search }
      : { mode: s.parameters.mode, size: s.parameters.resolution, seconds: s.parameters.durationSeconds }),
  }))
export type Seed = z.infer<typeof seedSchema>
export type SeedRef = z.infer<typeof ref>
// Per-kind numbering matches the attachment mapping sent to the model.
export function referenceNumber(refs: Pick<SeedRef, 'kind'>[], index: number) {
  return refs.slice(0, index + 1).filter((r) => r.kind === refs[index].kind).length
}
export function referenceLabel(refs: SeedRef[], index: number) {
  return kindLabel[refs[index].kind] + ' ' + referenceNumber(refs, index)
}
// Display names are independent of attachment order. Keep the exact path on disk.
export function referenceName(refs: readonly Pick<SeedRef, 'path'>[], index: number) {
  const path = refs[index].path
  const name = path.split('/').at(-1)!
  return refs.some((r, i) => i !== index && r.path.split('/').at(-1) === name) ? path : name
}

/** Only resolve text against the seed's declared inputs. A bare filename must be unique. */
export function promptReferences(prompt: string, refs: SeedRef[]) {
  const names = refs.map((r) => r.path.split('/').at(-1)!)
  const tokens = new Map<string, number>()
  refs.forEach((r, i) => {
    tokens.set('@「' + r.path + '」', i)
    tokens.set('`' + r.path + '`', i)
    const unique = names.indexOf(names[i]) === names.lastIndexOf(names[i])
    if (r.path.includes('/') || unique) {
      tokens.set(r.path, i)
      tokens.set('@' + r.path, i)
    }
    if (unique) {
      tokens.set(names[i], i)
      tokens.set('@' + names[i], i)
    }
  })
  if (!tokens.size) return []
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    [...tokens.keys()]
      .sort((a, b) => b.length - a.length)
      .map(escape)
      .join('|'),
    'g'
  )
  const result: { start: number; end: number; index: number }[] = []
  for (const m of prompt.matchAll(pattern)) {
    const start = m.index,
      end = start + m[0].length
    if (
      !m[0].startsWith('@「') &&
      !m[0].startsWith('`') &&
      ((!m[0].startsWith('@') && /[a-zA-Z0-9_.\/-]/.test(prompt[start - 1] ?? '')) ||
        /[a-zA-Z0-9_\/-]/.test(prompt[end] ?? '') || /^\.[a-zA-Z0-9]/.test(prompt.slice(end, end + 2)))
    )
      continue
    result.push({ start, end, index: tokens.get(m[0])! })
  }
  return result
}
/** A replacement deliberately opts into the new file, never its predecessor's fingerprint. */
export function replaceReference(prompt: string, refs: SeedRef[], index: number, path: string) {
  const old = refs[index]
  if (refs.some((r, i) => r.path === path && i !== index)) throw Error('这份素材已经在参考列表中')
  if (path.includes('」')) throw Error('素材路径包含引用结束符，请先重命名')
  const next = refs.map((r, i) =>
    i === index ? { path, kind: old.kind, ...(old.purpose ? { purpose: old.purpose } : {}) } : r
  )
  let text = prompt
  for (const hit of promptReferences(prompt, refs).reverse()) {
    if (hit.index === index) text = text.slice(0, hit.start) + '@「' + path + '」' + text.slice(hit.end)
  }
  if (text.length > 12000) throw Error('替换后提示词过长，请先精简提示词')
  return { prompt: text, references: next }
}
export function parseSeed(raw: string): Seed {
  try {
    if (raw.length <= seedLimit) return seedSchema.parse(JSON.parse(raw))
  } catch {
    /* invalid fields */
  }
  throw Error('提示词记录格式无效，请检查提示词、参考路径、输出文件名和参数。')
}
const stemOf = (name: string) => name.replace(/\.(seed\.json|png|jpe?g|webp|mp4|mp3|wav|m4a)$/i, '').toLowerCase()
/** What to call a new node: its own words when it has any, otherwise 「图片 1」. Never a name that is taken. */
export function nodeName(label: string, wanted: string, entries: Pick<Entry, 'name'>[]) {
  const taken = new Set(entries.map((e) => stemOf(e.name)))
  if (wanted) return taken.has(wanted.toLowerCase()) ? nextSeedName(wanted + '.x', entries) : wanted
  let n = 1
  while (taken.has((label + ' ' + n).toLowerCase())) n++
  return label + ' ' + n
}
/** The first clause of a prompt, as a file name. */
export const promptName = (prompt: string) => prompt
  .replace(/@「[^」]*」/g, '')
  .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
  .trim()
  .split(/[，。！？,!?]/)[0]
  .slice(0, 20)
  .replace(/^[.\s]+|[.\s]+$/g, '')
export function nextSeedName(outputName: string, entries: Pick<Entry, 'name'>[]) {
  const stem = outputName.replace(/\.[^.]+$/, '')
  const version = /-v(\d{1,8})$/i.exec(stem)
  const base = stem.slice(0, version?.index)
  const reserved = new Set(entries.map((e) => stemOf(e.name)))
  let n = Number(version?.[1] || 1) + 1
  while (reserved.has((base + '-v' + n).toLowerCase())) n++
  return base + '-v' + n
}
export const seedName = (s: Seed) => s.outputName.replace(/\.[^.]+$/, seedSuffix)
export const encodeSeed = (s: Seed) => JSON.stringify(seedSchema.parse(s), null, 2) + '\n'
/** `file` is what the draft is called on disk. After a rename its result takes that name too. */
export function draftContent(current: Seed, expected: Seed, next: Seed, file?: string) {
  if (encodeSeed(current) !== encodeSeed(expected)) throw Error('提示词已在别处修改，请重新打开')
  if (next.seedId !== current.seedId || (next.outputName !== current.outputName && seedName(next) !== file) || next.kind !== current.kind)
    throw Error('类型和文件名不能在这里修改')
  const content = encodeSeed(next)
  if (new TextEncoder().encode(content).length > seedLimit) throw Error('提示词不能超过 128 KiB')
  return content
}
export const seedWork = (s: Seed): MediaWork => s.kind === 'image' ? { model: s.model, size: priceKey(s.model, s.parameters.imageSize, s.parameters.quality) }
  : s.kind === 'video' ? { model: s.model, size: s.parameters.resolution, seconds: s.parameters.durationSeconds }
  : { model: s.model, size: s.references.some((r) => r.kind === 'video') ? 'video' : 'text' }
export interface SeedCard {
  /** What its price depends on. */
  work?: MediaWork
  seedId?: string
  tableSource?: ShotLink
  kind?: Seed['kind']
  spec?: string
  promptPreview?: string
  aspectRatio?: string
  referenceCount?: number
  referenceBase?: string
  /** Workspace-relative live preview. Never substitute live bytes for a pinned snapshot. */
  coverPath?: string
  /** Every live reference, for the lines that join them to the card. */
  referencePaths?: string[]
  state: MediaJobView['state'] | 'draft' | 'invalid' | 'linked' | 'used'
  phase: string
  result?: string
  jobId?: string
  resume?: boolean
  createdAt?: number
}
const states = {
  draft: '待生成',
  used: '已生成过',
  invalid: '格式异常',
  failed: '生成失败',
  interrupted: '已中断',
  preparing: '准备中',
  submitted: '已提交',
  running: '生成中',
  succeeded: '已完成',
  linked: '已关联',
}

export function seedStatusLabel(card: Pick<SeedCard, 'state' | 'phase'>) {
  if (card.state === 'running' || card.state === 'submitted' || card.state === 'preparing') {
    if (card.phase.includes('等待重试')) return '等待重试'
    if (card.phase.includes('等待恢复')) return '待恢复'
    if (card.phase.includes('恢复查询')) return '恢复中'
    if (card.phase.includes('下载')) return '下载中'
    if (card.phase.includes('保存成品')) return '保存中'
  }
  return states[card.state]
}

export function seedCard(s: Seed, base = ''): SeedCard {
  const live = s.references.filter((ref) => !ref.expectedHash).map((ref) => (base ? base + '/' : '') + ref.path)
  const cover = s.references.find((ref) => ref.kind === 'image' && !ref.expectedHash)
  return {
    kind: s.kind,
    work: seedWork(s),
    seedId: s.seedId,
    tableSource: s.tableSource,
    promptPreview: s.prompt
      .trim()
      .replace(/@「([^」]+)」/g, (token, path) => {
        const index = s.references.findIndex((r) => r.path === path)
        return index < 0 ? token : '@' + referenceName(s.references, index)
      })
      .replace(/\s+/g, ' ')
      .slice(0, 120),
    aspectRatio: s.kind === 'audio' || s.parameters.aspectRatio === 'auto' ? undefined : s.parameters.aspectRatio,
    referenceCount: s.references.length,
    referenceBase: base || undefined,
    coverPath: cover && (base ? base + '/' : '') + cover.path,
    referencePaths: live.length ? live : undefined,
    state: 'draft',
    phase: '待生成',
    spec: s.kind === 'image' ? s.parameters.imageSize : s.kind === 'video' ? durationLabel(s.parameters.durationSeconds)
      : s.parameters.durationSeconds ? s.parameters.durationSeconds + ' 秒' : s.outputName.split('.').at(-1)!.toUpperCase(),
  }
}
export const invalidSeed: SeedCard = { state: 'invalid', phase: '格式异常' }
export type GenerationRef = { path: string; kind: SeedRef['kind']; hash: string }

/** The canvas only needs identity, never the archived prompt or attachment bytes. */
export function generationRefs(refs: readonly SeedRef[], base = ''): GenerationRef[] | undefined {
  const inputs = refs.flatMap(({ path, kind, expectedHash }) =>
    expectedHash ? [{ path: base ? base + '/' + path : path, kind, hash: expectedHash }] : [])
  return inputs.length ? inputs : undefined
}

export interface Provenance {
  id: string
  seed: Seed
  at: number
  manual: boolean
  outputName: string
  base?: string
}
export interface SeedHistory {
  hash: string
  records: Provenance[]
}

// The same output bytes may be associated with several different prompts.
// Unpaired copies retain the history service's newest-first ordering.
export function sourceRecordIndex(records: readonly Provenance[], seedId?: string) {
  if (!seedId) return 0
  const id = seedId.toLowerCase()
  return Math.max(0, records.findIndex(record => record.seed.seedId.toLowerCase() === id))
}

export function projectSeeds(entries: Entry[]) {
  const byName = new Map(entries.map((e) => [e.name, e]))
  const paired = new Map<string, Entry>()
  for (const file of entries) {
    const name = file.seed?.result,
      result = name && byName.get(name)
    if (result && result.kind === 'file' && result.fileType === file.seed?.kind && !paired.has(result.name))
      paired.set(result.name, file)
  }
  if (!paired.size) return entries
  return entries.flatMap((e) => {
    if (paired.has(e.name)) return []
    const name = e.seed?.result
    if (!name || paired.get(name) !== e) return [e]
    return [
      {
        ...byName.get(name)!,
        seedSlot: {
          id: e.id,
          name: e.name,
          path: e.path,
          ...(e.seed?.state === 'linked' ? { manual: true as const } : {}),
          ...(e.seed?.aspectRatio ? { aspectRatio: e.seed.aspectRatio } : {}),
          ...(e.seed?.seedId ? { seedId: e.seed.seedId } : {}),
          ...(e.seed?.tableSource ? { tableSource: e.seed.tableSource } : {}),
          ...(e.seed?.work ? { work: e.seed.work } : {}),
        },
      },
    ]
  })
}
