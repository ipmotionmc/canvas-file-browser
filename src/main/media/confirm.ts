import type { AgentAnswer, GenerationEdit, GenerationGroup, GenerationSetting } from '@core/agent'
import { defaultModel, defaultRatio, mediaModel, modelQuality, ratiosAt, type MediaKind } from '@core/mediaModels'
import { imageSchema, sequenceSchema, videoSchema, type AudioInput, type ImageInput, type SequenceInput, type VideoInput } from './contracts'
import { MediaError } from './files'

/** Asks the user to check and change what the agent is about to generate. */
export type Confirm = (groups: GenerationGroup[]) => Promise<AgentAnswer>

type Single = ImageInput | VideoInput | AudioInput
const settings: GenerationSetting[] = ['model', 'aspectRatio', 'size', 'quality', 'durationSeconds', 'generateAudio']

/** The picture shape used when none was picked: 16:9 where the size allows it. */
export function imageRatio(model: string, size: string) {
  const shapes = ratiosAt(mediaModel(model)!, size)
  return shapes.includes('16:9') ? '16:9' : shapes.find(s => s !== 'auto') ?? shapes[0]
}

/** Every setting as it will be sent, defaults filled in, so the user sees what they pay for. */
export function describe(kind: MediaKind, input: Single, count = 1): GenerationGroup {
  const model = ('model' in input && input.model) || defaultModel[kind]
  const base = { kind, count, prompt: input.prompt, references: input.references ?? [], outputPath: count === 1 ? input.outputPath : undefined, model }
  if (kind === 'audio') return base
  if ('mode' in input || kind === 'video') {
    const v = input as VideoInput
    const size = v.resolution ?? '720p'
    return { ...base, mode: v.mode, aspectRatio: v.aspectRatio ?? defaultRatio(model, v.mode), size, durationSeconds: v.durationSeconds, generateAudio: v.generateAudio ?? true }
  }
  const i = input as ImageInput
  const size = i.imageSize ?? '1K'
  return { ...base, aspectRatio: i.aspectRatio ?? imageRatio(model, size), size, quality: modelQuality(mediaModel(model)!, i.quality) }
}

/** What the user changed, put back into the agent's request. Only settings of this kind are taken. */
export function apply<T extends Single>(kind: MediaKind, input: T, edit: GenerationEdit | undefined): T {
  if (!edit || kind === 'audio') return input
  const known = Object.fromEntries(Object.entries(edit).filter(([key]) => settings.includes(key as GenerationSetting)))
  const next: Record<string, unknown> = { ...input }
  if (known.model !== undefined) next.model = known.model
  if (known.aspectRatio !== undefined) next.aspectRatio = known.aspectRatio
  if (known.size !== undefined) next[kind === 'image' ? 'imageSize' : 'resolution'] = known.size
  if (kind === 'image') {
    if (known.quality !== undefined) next.quality = known.quality
    // A model without tiers takes none.
    if (!mediaModel(String(next.model ?? defaultModel.image))?.qualities?.length) delete next.quality
  } else {
    if (known.durationSeconds !== undefined) next.durationSeconds = known.durationSeconds
    if (known.generateAudio !== undefined) next.generateAudio = known.generateAudio
  }
  const schema = kind === 'image' ? imageSchema : videoSchema
  const parsed = schema.safeParse(next)
  if (!parsed.success) throw new MediaError('确认后的生成参数无效，未提交')
  return parsed.data as T
}

/** A shot plan is confirmed as up to two groups, its pictures and its videos; a change applies to every shot. */
export function describePlan(input: SequenceInput): GenerationGroup[] {
  const groups: GenerationGroup[] = []
  const group = (kind: 'image' | 'video', inputs: Single[]) => {
    if (!inputs.length) return
    const all = inputs.map(i => describe(kind, i, inputs.length))
    const first = all[0]
    const mixed = settings.filter(key => all.some(g => g[key] !== first[key]))
    groups.push({ ...first, prompt: inputs.length === 1 ? first.prompt : inputs.map((i, n) => `${n + 1}. ${i.prompt}`).join('\n'),
      references: [...new Set(all.flatMap(g => g.references))], ...(mixed.length && { mixed }) })
  }
  group('image', input.shots.flatMap(s => s.image ? [{ ...s.image, requestId: input.requestId }] : []))
  group('video', input.shots.map(s => ({ ...s.video, requestId: input.requestId, mode: 'reference' as const })))
  return groups
}

export function applyPlan(input: SequenceInput, groups: GenerationGroup[], edits: GenerationEdit[] | undefined): SequenceInput {
  if (!edits?.length) return input
  const edit = (kind: 'image' | 'video') => edits[groups.findIndex(g => g.kind === kind)]
  const shots = input.shots.map(shot => {
    const video = apply('video', { ...shot.video, requestId: input.requestId, mode: 'reference' as const }, edit('video'))
    const { requestId: _, mode: __, ...videoRest } = video
    const next: SequenceInput['shots'][number] = { ...shot, video: { ...videoRest, durationSeconds: video.durationSeconds as number } }
    if (shot.image) {
      const { requestId: _r, ...image } = apply('image', { ...shot.image, requestId: input.requestId }, edit('image'))
      next.image = image
    }
    return next
  })
  const parsed = sequenceSchema.safeParse({ ...input, shots })
  if (!parsed.success) throw new MediaError('确认后的分镜参数无效，未提交')
  return parsed.data
}

export const cancelled = () => new MediaError('用户取消了这次生成，未提交。可以按用户的意见调整模型、画幅或时长后再提出，或先问用户想要的参数。')

/** Keeps a confirmed request, so the agent asking again with the same request ID is not asked twice. */
export class Confirmations {
  private answered = new Map<string, { asked: string; final: unknown }>()
  private turns = new Set<string>()
  constructor(private confirm?: Confirm) {}
  /** Turns already told not to ask again. */
  quiet(turn: string) { return this.turns.has(turn) }
  async single<T extends Single>(turn: string, kind: MediaKind, input: T, submitted: boolean): Promise<T> {
    if (!this.confirm || kind === 'audio') return input
    const key = JSON.stringify([turn, kind, input.requestId]), asked = JSON.stringify(input)
    const known = this.answered.get(key)
    if (known?.asked === asked) return known.final as T
    if (submitted || this.turns.has(turn)) return input
    const answer = await this.confirm([describe(kind, input)])
    if (!answer.approved) throw cancelled()
    if (answer.allowForTurn) this.turns.add(turn)
    const final = apply(kind, input, answer.generation?.[0])
    this.answered.set(key, { asked, final })
    return final
  }
  async plan(turn: string, input: SequenceInput, submitted: boolean): Promise<SequenceInput> {
    if (!this.confirm) return input
    const key = JSON.stringify([turn, 'plan', input.requestId]), asked = JSON.stringify(input)
    const known = this.answered.get(key)
    if (known?.asked === asked) return known.final as SequenceInput
    if (submitted || this.turns.has(turn)) return input
    const groups = describePlan(input)
    const answer = await this.confirm(groups)
    if (!answer.approved) throw cancelled()
    if (answer.allowForTurn) this.turns.add(turn)
    const final = applyPlan(input, groups, answer.generation)
    this.answered.set(key, { asked, final })
    return final
  }
}

export const generationSettings = settings
