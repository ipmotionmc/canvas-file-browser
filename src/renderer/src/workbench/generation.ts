import { audioReferenceIssue, AUTO_DURATION, defaultModel, defaultRatio, durationLabel, maxReferences, mediaModel, mediaModels, modelQuality, ratiosAt, type MediaKind, type MediaModel } from '@core/mediaModels'
import type { Seed, SeedRef } from '@core/seed'

/** What the user is making. First and last frames are a way to make a video, so they get their own tab. */
export const modes = ['image', 'video', 'frames', 'audio'] as const
export type Mode = (typeof modes)[number]
export const kindOf = (mode: Mode): MediaKind => mode === 'frames' ? 'video' : mode
export const modeOf = (seed: Seed): Mode => seed.kind === 'video' && seed.parameters.mode === 'frames' ? 'frames' : seed.kind

export interface Settings {
  model: string
  ratio: string
  size: string
  /** The tier of a model that has them, else empty. */
  quality: string
  seconds: number
  sound: boolean
  lastFrame: boolean
  thinking: boolean
  search: boolean
  speechRate: number
  pitch: number
  loudness: number
  subtitles: boolean
}
const defaults: Record<MediaKind, Settings> = Object.fromEntries((['image', 'video', 'audio'] as const).map(kind => [kind, {
  model: defaultModel[kind], ratio: '16:9', size: { image: '2K', video: '720p', audio: 'mp3' }[kind], quality: '', seconds: 8, sound: true, lastFrame: false,
  thinking: false, search: false, speechRate: 0, pitch: 0, loudness: 0, subtitles: false,
}])) as Record<MediaKind, Settings>

/** Keep every choice valid when the model changes: a 1080p draft moved to Fast becomes 720p, not an error. */
export function fit(settings: Settings): Settings {
  const model = mediaModel(settings.model)
  if (!model) return settings
  const { duration } = model
  const size = model.sizes.includes(settings.size) ? settings.size : model.sizes.includes(defaults[model.kind].size) ? defaults[model.kind].size : model.sizes[0]
  const shapes = ratiosAt(model, size)
  const seconds = settings.seconds === AUTO_DURATION && model.fixedDuration ? 8 : settings.seconds
  return {
    ...settings,
    ratio: !shapes.length || shapes.includes(settings.ratio) ? settings.ratio : shapes.includes('16:9') ? '16:9' : shapes[0],
    size,
    quality: modelQuality(model, model.qualities?.includes(settings.quality) ? settings.quality : undefined) ?? '',
    seconds: !duration || seconds === AUTO_DURATION ? seconds : Math.min(duration.max, Math.max(duration.min, Math.round(seconds) || duration.min)),
    thinking: settings.thinking && !!model.thinking,
    search: settings.search && !!model.search,
  }
}

const memory = 'bohu.generation'
/** The last used shape, size and model carry over to the next draft. Web search never does: it changes the content. */
export function rememberedSettings(): Record<MediaKind, Settings> {
  const result = structuredClone(defaults)
  try {
    const saved = JSON.parse(localStorage.getItem(memory) ?? '{}')
    for (const kind of ['image', 'video', 'audio'] as const) {
      for (const key of Object.keys(result[kind]) as (keyof Settings)[])
        if (typeof saved[kind]?.[key] === typeof result[kind][key]) Object.assign(result[kind], { [key]: saved[kind][key] })
      if (mediaModel(result[kind].model)?.kind !== kind) result[kind].model = defaultModel[kind]
      result[kind] = fit({ ...result[kind], search: false })
    }
  } catch { /* Storage is optional. */ }
  return result
}
export function rememberSettings(settings: Record<MediaKind, Settings>) {
  try { localStorage.setItem(memory, JSON.stringify(settings)) } catch { /* Storage is optional. */ }
}
export function settingsOf(seed: Seed, base: Settings): Settings {
  if (seed.kind === 'image') {
    const { aspectRatio: ratio, imageSize: size, quality, thinking, search } = seed.parameters
    return fit({ ...base, model: seed.model, ratio, size, quality: quality ?? '', thinking: !!thinking, search: !!search })
  }
  if (seed.kind === 'video') {
    const { aspectRatio: ratio, resolution: size, durationSeconds: seconds, generateAudio: sound, returnLastFrame } = seed.parameters
    return { ...base, model: seed.model, ratio, size, seconds, sound, lastFrame: !!returnLastFrame }
  }
  const { speechRate = 0, pitch = 0, loudness = 0, subtitles } = seed.parameters
  return { ...base, size: /\.wav$/i.test(seed.outputName) ? 'wav' : 'mp3', speechRate, pitch, loudness, subtitles: !!subtitles }
}

/** Some models copy the first frame's shape, so there is nothing to choose. The saved choice is kept for other modes. */
export const ratiosOf = (mode: Mode, model: MediaModel, size?: string) => defaultRatio(model.id, mode) === 'auto' ? ['auto'] : ratiosAt(model, size)
export function ratioOf(mode: Mode, s: Settings) {
  const model = mediaModel(s.model), ratios = model ? ratiosOf(mode, model, s.size) : []
  return !ratios.length || ratios.includes(s.ratio) ? s.ratio : ratios[0]
}
export function parametersOf(mode: Mode, s: Settings, refs: number) {
  if (mode === 'image') return { aspectRatio: ratioOf(mode, s), imageSize: s.size, ...(s.quality && mediaModel(s.model)?.qualities?.includes(s.quality) && { quality: s.quality }),
    ...(s.thinking && { thinking: true }), ...(s.search && { search: true }) }
  if (mode === 'audio') return { ...(s.speechRate && { speechRate: s.speechRate }), ...(s.pitch && { pitch: s.pitch }),
    ...(s.loudness && { loudness: s.loudness }), ...(s.subtitles && { subtitles: true }) }
  return { mode: mode === 'frames' ? 'frames' : refs ? 'reference' : 'text', aspectRatio: ratioOf(mode, s), durationSeconds: s.seconds,
    resolution: s.size, generateAudio: s.sound, ...(s.lastFrame && { returnLastFrame: true }) }
}

export const sizeLabel = (size: string) => size === '4k' || size === '2k' ? size.toUpperCase() : size
export const qualityLabel = (quality: string) => ({ low: '低质量', medium: '中质量', high: '高质量' } as Record<string, string>)[quality] ?? quality
export const ratioLabel = (ratio: string) => ratio === 'auto' ? '自适应' : ratio
/** One line for the settings button, recipes and history. */
export function seedSpec(seed: Seed): string[] {
  if (seed.kind === 'image') return [ratioLabel(seed.parameters.aspectRatio), seed.parameters.imageSize, seed.parameters.quality ? qualityLabel(seed.parameters.quality) : '', seed.parameters.thinking ? '深度思考' : '', seed.parameters.search ? '联网搜索' : ''].filter(Boolean)
  if (seed.kind === 'video') return [seed.parameters.mode === 'frames' ? '首尾帧' : '', ratioLabel(seed.parameters.aspectRatio), sizeLabel(seed.parameters.resolution), durationLabel(seed.parameters.durationSeconds),
    seed.parameters.generateAudio ? '含声音' : '无声'].filter(Boolean)
  return [seed.parameters.durationSeconds ? seed.parameters.durationSeconds + ' 秒' : seed.outputName.split('.').at(-1)!.toUpperCase()]
}

export function referenceLimit(mode: Mode, model: string) {
  return mode === 'frames' ? 2 : maxReferences(mediaModel(model) ?? mediaModel(defaultModel[kindOf(mode)])!)
}
/** Why these references cannot be used in a mode, or undefined when they can. */
export function referenceIssue(mode: Mode, refs: Pick<SeedRef, 'kind'>[], model: string) {
  const names = { image: '图片', video: '视频', audio: '音频' }
  if (mode === 'frames') return refs.length > 2 || refs.some(r => r.kind !== 'image') ? '首尾帧只能使用一张首帧和一张尾帧图片，请先移除其他素材' : undefined
  if (mode === 'audio') return audioReferenceIssue(refs.map(r => r.kind))
  const { label, references } = mediaModel(model) ?? mediaModel(defaultModel[mode])!
  for (const kind of ['image', 'video', 'audio'] as const) {
    const count = refs.filter(r => r.kind === kind).length
    if (count > references[kind]) return references[kind] ? `${label} 最多引用 ${references[kind]} 份${names[kind]}素材` : `${label} 不支持${names[kind]}参考，请先移除`
  }
}
export function availableModels(kind: MediaKind, offered?: string[]): MediaModel[] {
  const all = mediaModels.filter(m => m.kind === kind)
  const usable = offered && all.filter(m => offered.includes(m.id))
  return usable?.length ? usable : all
}
