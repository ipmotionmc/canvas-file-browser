import type { AgentAnswer, GenerationChoice, GenerationGroup, GenerationJob } from '@core/agent'
import { defaultModel, defaultRatio, mediaModel, modelQuality, modelsFor, ratiosAt, sizesFor, type MediaKind } from '@core/mediaModels'
import { imageSchema, sequenceSchema, videoSchema, type AudioInput, type ImageInput, type SequenceInput, type VideoInput } from './contracts'
import { MediaError } from './files'

/** Tells the user what the agent is about to generate and what it costs, and waits for a yes or no, maybe with another model. */
export type Confirm = (groups: GenerationGroup[]) => Promise<AgentAnswer>

type Single = ImageInput | VideoInput | AudioInput
const shown = ['model', 'aspectRatio', 'size', 'quality', 'durationSeconds', 'generateAudio'] as const
const kinds: Record<string, 'image' | 'video' | 'audio'> = { png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', mp4: 'video', mov: 'video', webm: 'video', mp3: 'audio', wav: 'audio', m4a: 'audio' }
/** What the agent attached, by file type: the media tools take nothing else. */
const referenceKinds = (paths: string[] = []) => paths.map(p => kinds[p.split('.').pop()!.toLowerCase()]).filter(Boolean)

/** The picture shape used when none was picked: 16:9 where the size allows it. */
export function imageRatio(model: string, size: string) {
  const shapes = ratiosAt(mediaModel(model)!, size)
  return shapes.includes('16:9') ? '16:9' : shapes.find(s => s !== 'auto') ?? shapes[0]
}

/** Every setting as it will be sent, defaults filled in, so the user sees what they pay for. */
export function describe(kind: MediaKind, input: Single, count = 1, extraKinds: GenerationJob['referenceKinds'] = []): GenerationGroup {
  const model = ('model' in input && input.model) || defaultModel[kind]
  const refs = [...referenceKinds(input.references), ...extraKinds]
  const base = { kind, count, prompt: input.prompt, references: input.references ?? [], outputPath: count === 1 ? input.outputPath : undefined, model }
  if (kind === 'audio') return { ...base, jobs: [{ model, size: refs.includes('video') ? 'video' : 'text', referenceKinds: refs }] }
  if ('mode' in input || kind === 'video') {
    const v = input as VideoInput
    const size = v.resolution ?? '720p', ratio = v.aspectRatio ?? defaultRatio(model, v.mode)
    return { ...base, mode: v.mode, aspectRatio: ratio, size, durationSeconds: v.durationSeconds, generateAudio: v.generateAudio ?? true,
      jobs: [{ model, size, seconds: v.durationSeconds, ratio, mode: v.mode, referenceKinds: refs }] }
  }
  const i = input as ImageInput
  const size = i.imageSize ?? '1K', ratio = i.aspectRatio ?? imageRatio(model, size), quality = modelQuality(mediaModel(model)!, i.quality)
  return { ...base, aspectRatio: ratio, size, quality, jobs: [{ model, size, quality, ratio, referenceKinds: refs }] }
}

/** The user's pick, checked against what the jobs need: a model, size or tier that cannot make them is refused, not sent. */
function checked(kind: MediaKind, group: GenerationGroup, choice: GenerationChoice | null | undefined) {
  if (!choice || kind === 'audio') return
  const model = mediaModel(choice.model)
  if (!model || !modelsFor(kind, group.jobs).some(m => m.id === model.id)) throw new MediaError('所选模型做不了这次生成，未提交，未扣费。')
  const size = choice.size ?? group.jobs[0].size
  if (!sizesFor(model.id, kind, group.jobs).includes(size)) throw new MediaError(`${model.label} 不支持 ${size}，未提交，未扣费。`)
  if (choice.quality && !model.qualities?.includes(choice.quality)) throw new MediaError(`${model.label} 不支持这个质量档，未提交，未扣费。`)
  return { model: model.id, size, quality: modelQuality(model, choice.quality) }
}

/** The pick put into one request. Nothing else the agent asked for changes. */
function applied<T extends Single>(kind: MediaKind, input: T, pick: ReturnType<typeof checked>): T {
  if (!pick) return input
  const next: Record<string, unknown> = { ...input, model: pick.model, [kind === 'image' ? 'imageSize' : 'resolution']: pick.size }
  if (kind === 'image') {
    if (pick.quality) next.quality = pick.quality
    else delete next.quality
  }
  const parsed = (kind === 'image' ? imageSchema : videoSchema).safeParse(next)
  if (!parsed.success) throw new MediaError('所选模型做不了这次生成，未提交，未扣费。')
  return parsed.data as T
}

/** A shot plan is shown as up to two groups, its pictures and its videos, each job as it is. */
export function describePlan(input: SequenceInput): GenerationGroup[] {
  const groups: GenerationGroup[] = []
  const group = (kind: 'image' | 'video', all: GenerationGroup[], prompts: string[]) => {
    if (!all.length) return
    const first = all[0]
    const mixed = shown.filter(key => all.some(g => g[key] !== first[key]))
    groups.push({ ...first, count: all.length, outputPath: all.length === 1 ? first.outputPath : undefined,
      prompt: all.length === 1 ? first.prompt : prompts.map((p, n) => `${n + 1}. ${p}`).join('\n'),
      references: [...new Set(all.flatMap(g => g.references))], jobs: all.flatMap(g => g.jobs), ...(mixed.length && { mixed }) })
  }
  const images = input.shots.flatMap(s => s.image ? [s.image] : [])
  group('image', images.map(i => describe('image', { ...i, requestId: input.requestId })), images.map(i => i.prompt))
  // A shot's video refers to its new keyframe as well as to what it names.
  group('video', input.shots.map(s => {
    const mode = s.image || s.video.references?.length ? 'reference' as const : 'text' as const
    return describe('video', { ...s.video, requestId: input.requestId, mode }, 1, s.image ? ['image'] : [])
  }), input.shots.map(s => s.video.prompt))
  return groups
}

function appliedPlan(input: SequenceInput, groups: GenerationGroup[], choices: AgentAnswer['generation']): SequenceInput {
  const pick = (kind: 'image' | 'video') => { const i = groups.findIndex(g => g.kind === kind); return i < 0 ? undefined : checked(kind, groups[i], choices?.[i]) }
  const image = pick('image'), video = pick('video')
  if (!image && !video) return input
  const shots = input.shots.map(shot => {
    const { requestId: _, mode: __, ...v } = applied('video', { ...shot.video, requestId: input.requestId, mode: 'reference' as const }, video)
    const next: SequenceInput['shots'][number] = { ...shot, video: { ...v, durationSeconds: shot.video.durationSeconds } }
    if (shot.image) {
      const { requestId: _r, ...i } = applied('image', { ...shot.image, requestId: input.requestId }, image)
      next.image = i
    }
    return next
  })
  const parsed = sequenceSchema.safeParse({ ...input, shots })
  if (!parsed.success) throw new MediaError('所选模型做不了这次分镜，未提交，未扣费。')
  return parsed.data
}

export const cancelled = () => new MediaError('用户取消了这次生成，未提交，未扣费。')

/** Asks once per request: the agent repeating a request it already had confirmed, or already sent, is not asked again. */
export class Confirmations {
  private answered = new Map<string, unknown>()
  private turns = new Set<string>()
  constructor(private confirm?: Confirm) {}
  private async ask<T>(turn: string, key: string, input: T, groups: () => GenerationGroup[], submitted: boolean, apply: (g: GenerationGroup[], a: AgentAnswer) => T): Promise<T> {
    if (this.answered.has(key)) return this.answered.get(key) as T
    if (!this.confirm || submitted || this.turns.has(turn)) return input
    const shownGroups = groups()
    const answer = await this.confirm(shownGroups)
    if (!answer.approved) throw cancelled()
    const final = apply(shownGroups, answer)
    if (answer.allowForTurn) this.turns.add(turn)
    this.answered.set(key, final)
    return final
  }
  single<T extends Single>(turn: string, kind: MediaKind, input: T, submitted: boolean): Promise<T> {
    if (kind === 'audio') return Promise.resolve(input)
    return this.ask(turn, JSON.stringify([turn, kind, input]), input, () => [describe(kind, input)], submitted,
      (groups, answer) => applied(kind, input, checked(kind, groups[0], answer.generation?.[0])))
  }
  plan(turn: string, input: SequenceInput, submitted: boolean): Promise<SequenceInput> {
    return this.ask(turn, JSON.stringify([turn, 'plan', input]), input, () => describePlan(input), submitted,
      (groups, answer) => appliedPlan(input, groups, answer.generation))
  }
}
