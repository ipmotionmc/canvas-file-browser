import catalog from '../../services/generation/models.json' with { type: 'json' }

/** One list for the interface, agent tools, direct mode and the Go service, which embeds the same file. */
export type MediaKind = 'image' | 'video' | 'audio'
export interface MediaModel {
  id: string
  kind: MediaKind
  label: string
  default?: boolean
  /** Used when the default is not offered. */
  backup?: boolean
  /** Model name on each gateway. A gateway without an entry does not offer the model. */
  upstream: Partial<Record<'ppio' | 'novita' | 'volcengine', string>>
  /** "auto" leaves the choice to the model. */
  ratios: string[]
  /** Picture size, video resolution or audio format. */
  sizes: string[]
  references: Record<'image' | 'video' | 'audio', number>
  duration?: { min: number; max: number }
  /** Longest reference clip or recording, and the most all of them may add up to. */
  clipSeconds?: number
  /** Stated here when it differs from what the gateway reports. */
  clipPixels?: { minPixels: number; maxPixels: number }
  /** Decides between reference, edit and extend from the prompt. Edits, extensions and first or last frames then
   * keep the shape of their input, and sound alone is accepted. */
  infersTask?: boolean
  thinking?: boolean
  search?: boolean
  /** The request shape: gemini, gpt-image, seedance, pixverse or seed-audio. */
  api: 'gemini' | 'gpt-image' | 'seedance' | 'pixverse' | 'seed-audio'
  /** Shapes per size where they differ from ratios, e.g. GPT Image 2 at 4K. */
  ratiosBySize?: Record<string, string[]>
  /** A price tier besides the size. */
  qualities?: string[]
  defaultQuality?: string
  /** Video modes offered; all three when unset. */
  modes?: ('text' | 'reference' | 'frames')[]
  /** How the prompt names a reference: "Image 2" unless ref ("@ref3"). */
  prompt?: 'ref'
  /** A video from frames keeps the first frame's shape. */
  followsFrames?: boolean
  /** Pictures frames mode takes: a first and a last frame unless 1. */
  frames?: number
  /** The length must be given; the model does not choose it. */
  fixedDuration?: boolean
}
export const mediaModels = catalog.models as MediaModel[]
export const defaultModel = { image: 'nano-banana-2', video: 'pixverse-v7', audio: 'seed-audio-1.5' } as const
/** What a job saved without a model was made with: the default until PixVerse V7 took its place. */
export const legacyModel = { image: 'nano-banana-2', video: 'seedance-2.0', audio: 'seed-audio-1.5' } as const
export const AUTO_DURATION = -1
export const mediaModel = (id: string) => mediaModels.find(m => m.id === id)
/** The default where the service offers it, else the backup, else whatever it offers. All are offered when it does not say. */
export function offeredDefault(kind: MediaKind, offered?: string[]): string {
  const ok = (id: string) => !offered || offered.includes(id)
  if (ok(defaultModel[kind])) return defaultModel[kind]
  const own = mediaModels.filter(m => m.kind === kind && ok(m.id))
  return (own.find(m => m.backup) ?? own[0])?.id ?? defaultModel[kind]
}
const of = (kind: MediaKind) => mediaModels.filter(m => m.kind === kind)
const union = (kind: MediaKind, field: 'ratios' | 'sizes') => [...new Set(of(kind).flatMap(m => m[field]))] as [string, ...string[]]
export const modelIds = (kind: MediaKind) => of(kind).map(m => m.id) as [string, ...string[]]
export const modelRatios = { image: union('image', 'ratios'), video: union('video', 'ratios') }
export const modelSizes = { image: union('image', 'sizes'), video: union('video', 'sizes') }
export const modelQualities = [...new Set(mediaModels.flatMap(m => m.qualities ?? []))] as [string, ...string[]]
/** The tier used when none was picked, or undefined for a model without tiers. */
export const modelQuality = (model: MediaModel, asked?: string) => model.qualities?.length ? asked ?? model.defaultQuality ?? model.qualities[0] : undefined
/** The key of its price: the size, and the tier for a model that has them, e.g. "2K/medium". */
export const priceKey = (id: string, size: string, quality?: string) => {
  const model = mediaModel(id)
  const tier = model && modelQuality(model, quality)
  return tier ? size + '/' + tier : size
}
/** Shapes the model offers at a size. */
export const ratiosAt = (model: MediaModel, size?: string) => (size && model.ratiosBySize?.[size]) || model.ratios
export const modeOffered = (model: MediaModel, mode?: string) => !mode || !model.modes || model.modes.includes(mode as never)
export const maxVideoSeconds = Math.max(...of('video').map(m => m.duration!.max))
export const minVideoSeconds = Math.min(...of('video').map(m => m.duration!.min))
/** Used when no shape was chosen. */
export const defaultRatio = (id: string, mode?: string) => mode === 'frames' && (mediaModel(id)?.infersTask || mediaModel(id)?.followsFrames) ? 'auto' : '16:9'
export const maxReferences = (model: MediaModel) => Object.values(model.references).reduce((a, b) => a + b, 0)
/** Across every model of a kind, for schemas that are checked per model afterwards. */
export const mostReferences = { image: Math.max(...of('image').map(maxReferences)), video: Math.max(...of('video').map(maxReferences)) }
/** Seed Audio takes one picture, or recordings with at most one clip. */
export const audioReferenceIssue = (kinds: MediaKind[]) => {
  const count = (kind: MediaKind) => kinds.filter(k => k === kind).length
  if (count('image') && kinds.length > 1) return '音频参考图片只能单独使用一张，不能与音频或视频混用'
  if (count('video') > 1 || count('audio') > 6) return '音频最多参考 6 段音频和 1 段视频'
}
const kindNames = { image: '图片', video: '视频', audio: '音频' }
/** Why these references cannot be used with a video or picture model, or undefined when they can. */
export function modelReferenceIssue(id: string, mode: string | undefined, kinds: MediaKind[]) {
  const model = mediaModel(id)
  if (!model) return '不支持此生成模型'
  if (mode === 'text') return kinds.length ? '文生视频不接受参考素材，请改用 reference 模式' : undefined
  if (mode === 'frames') return !kinds.length || kinds.length > 2 || kinds.some(k => k !== 'image')
    ? '首尾帧模式需要一张首帧图片，可再加一张尾帧图片，不能混用其他素材'
    : model.frames === 1 && kinds.length > 1 ? model.label + ' 只支持首帧，不支持尾帧' : undefined
  for (const kind of ['image', 'video', 'audio'] as const) {
    const most = model.references[kind]
    if (kinds.filter(k => k === kind).length > most)
      return most ? `${model.label} 最多引用 ${most} 份${kindNames[kind]}素材` : `${model.label} 不支持${kindNames[kind]}参考`
  }
  if (mode !== 'reference') return
  if (!kinds.length) return '参考模式至少需要一份素材'
  if (!model.infersTask && kinds.every(k => k === 'audio')) return model.label + ' 的参考模式至少需要一张图片或一个视频，不能只有音频'
}
export const durationLabel = (seconds: number) => seconds === AUTO_DURATION ? '自动时长' : seconds + ' 秒'

/** The combination is checked per model: the fast variants stop at 720p, for example. */
export function modelIssue(id: string, options: { mode?: string; ratio?: string; size?: string; seconds?: number; thinking?: boolean; search?: boolean; quality?: string }) {
  const model = mediaModel(id)
  if (!model) return '不支持此生成模型'
  const { mode, ratio, size, seconds, thinking, search, quality } = options
  if (!modeOffered(model, mode)) return model.label + ' 不支持' + ({ text: '文生视频', reference: '参考素材', frames: '首尾帧' } as Record<string, string>)[mode!]
  if (ratio && !model.ratios.includes(ratio)) return model.label + ' 不支持画幅 ' + ratio
  if (ratio && size && !ratiosAt(model, size).includes(ratio)) return `${model.label} 的 ${size} 只支持画幅 ${ratiosAt(model, size).join('、')}`
  if (quality && !model.qualities?.includes(quality)) return model.qualities?.length ? model.label + ' 不支持质量 ' + quality : model.label + ' 不支持选择质量'
  if (ratio && ratio !== 'auto' && defaultRatio(id, mode) === 'auto') return model.label + ' 的首尾帧视频跟随首帧画幅，请选择自适应'
  if (size && !model.sizes.includes(size)) return model.label + ' 不支持 ' + size
  if (seconds === AUTO_DURATION && model.fixedDuration) return model.label + ' 需要指定时长，不能由模型自动决定'
  if (seconds !== undefined && seconds !== AUTO_DURATION && model.duration && (seconds < model.duration.min || seconds > model.duration.max))
    return `${model.label} 的时长需为 ${model.duration.min}–${model.duration.max} 秒，或由模型自动决定`
  if ((thinking && !model.thinking) || (search && !model.search)) return model.label + ' 不支持这项参数'
}

/** What a job needs from a model: its shape, length, mode and references. */
export interface ModelNeeds { ratio?: string; seconds?: number; mode?: string; referenceKinds?: MediaKind[] }
const fits = (id: string, kind: MediaKind, job: ModelNeeds, size?: string) => kind === 'audio' ? true
  : !modelIssue(id, { mode: job.mode, ratio: job.ratio, seconds: job.seconds, size }) && !modelReferenceIssue(id, kind === 'video' ? job.mode : undefined, job.referenceKinds ?? [])
/** Sizes of a model at which every job can be made. */
export const sizesFor = (id: string, kind: MediaKind, jobs: ModelNeeds[]) =>
  (mediaModel(id)?.sizes ?? []).filter(size => jobs.every(job => fits(id, kind, job, size)))
/** Models, among those the service offers, that can make every job as the agent described it. */
export function modelsFor(kind: MediaKind, jobs: ModelNeeds[], offered?: string[]) {
  return mediaModels.filter(m => m.kind === kind && (!offered || offered.includes(m.id)) && jobs.every(job => fits(m.id, kind, job)) && sizesFor(m.id, kind, jobs).length)
}
/** The size to use after switching model: the current one where it fits, else the usual default, else the first that fits. */
export function sizeAfterSwitch(id: string, kind: MediaKind, jobs: ModelNeeds[], current?: string) {
  const sizes = sizesFor(id, kind, jobs)
  const usual = kind === 'image' ? '1K' : '720p'
  return current && sizes.includes(current) ? current : sizes.includes(usual) ? usual : sizes[0]
}
