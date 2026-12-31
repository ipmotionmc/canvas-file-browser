import type { AgentAnswer, GenerationGroup, GenerationWork } from '@core/agent'
import { defaultModel, defaultRatio, mediaModel, modelQuality, priceKey, ratiosAt, type MediaKind } from '@core/mediaModels'
import type { AudioInput, ImageInput, SequenceInput, VideoInput } from './contracts'
import { MediaError } from './files'

/** Tells the user what the agent is about to generate and what it costs, and waits for a yes or no. */
export type Confirm = (groups: GenerationGroup[]) => Promise<AgentAnswer>

type Single = ImageInput | VideoInput | AudioInput
const shown = ['model', 'aspectRatio', 'size', 'quality', 'durationSeconds', 'generateAudio'] as const

/** The picture shape used when none was picked: 16:9 where the size allows it. */
export function imageRatio(model: string, size: string) {
  const shapes = ratiosAt(mediaModel(model)!, size)
  return shapes.includes('16:9') ? '16:9' : shapes.find(s => s !== 'auto') ?? shapes[0]
}

/** What the job is charged for. A recording's length is only known once it is made. */
function work(g: Omit<GenerationGroup, 'works'>): GenerationWork {
  if (g.kind === 'audio') return { model: g.model, size: g.references.length ? 'video' : 'text' }
  return { model: g.model, size: priceKey(g.model, g.size!, g.quality), ...(g.kind === 'video' && { seconds: g.durationSeconds }) }
}

/** Every setting as it will be sent, defaults filled in, so the user sees what they pay for. */
export function describe(kind: MediaKind, input: Single, count = 1): GenerationGroup {
  const model = ('model' in input && input.model) || defaultModel[kind]
  const base = { kind, count, prompt: input.prompt, references: input.references ?? [], outputPath: count === 1 ? input.outputPath : undefined, model }
  let g: Omit<GenerationGroup, 'works'> = base
  if ('mode' in input || kind === 'video') {
    const v = input as VideoInput
    g = { ...base, mode: v.mode, aspectRatio: v.aspectRatio ?? defaultRatio(model, v.mode), size: v.resolution ?? '720p', durationSeconds: v.durationSeconds, generateAudio: v.generateAudio ?? true }
  } else if (kind === 'image') {
    const i = input as ImageInput
    const size = i.imageSize ?? '1K'
    g = { ...base, aspectRatio: i.aspectRatio ?? imageRatio(model, size), size, quality: modelQuality(mediaModel(model)!, i.quality) }
  }
  return { ...g, works: [work(g)] }
}

/** A shot plan is shown as up to two groups, its pictures and its videos, priced shot by shot. */
export function describePlan(input: SequenceInput): GenerationGroup[] {
  const groups: GenerationGroup[] = []
  const group = (kind: 'image' | 'video', inputs: Single[]) => {
    if (!inputs.length) return
    const all = inputs.map(i => describe(kind, i, inputs.length))
    const first = all[0]
    const mixed = shown.filter(key => all.some(g => g[key] !== first[key]))
    groups.push({ ...first, prompt: inputs.length === 1 ? first.prompt : inputs.map((i, n) => `${n + 1}. ${i.prompt}`).join('\n'),
      references: [...new Set(all.flatMap(g => g.references))], works: all.flatMap(g => g.works), ...(mixed.length && { mixed }) })
  }
  group('image', input.shots.flatMap(s => s.image ? [{ ...s.image, requestId: input.requestId }] : []))
  group('video', input.shots.map(s => ({ ...s.video, requestId: input.requestId, mode: 'reference' as const })))
  return groups
}

export const cancelled = () => new MediaError('用户取消了这次生成，未提交，未扣费。')

/** Asks once per request: the agent repeating a request it already had confirmed, or already sent, is not asked again. */
export class Confirmations {
  private confirmed = new Set<string>()
  private turns = new Set<string>()
  constructor(private confirm?: Confirm) {}
  private async ask(turn: string, key: string, groups: () => GenerationGroup[], submitted: boolean) {
    if (!this.confirm || submitted || this.turns.has(turn) || this.confirmed.has(key)) return
    const answer = await this.confirm(groups())
    if (!answer.approved) throw cancelled()
    if (answer.allowForTurn) this.turns.add(turn)
    this.confirmed.add(key)
  }
  async single<T extends Single>(turn: string, kind: MediaKind, input: T, submitted: boolean): Promise<T> {
    if (kind !== 'audio') await this.ask(turn, JSON.stringify([turn, kind, input.requestId, input]), () => [describe(kind, input)], submitted)
    return input
  }
  async plan(turn: string, input: SequenceInput, submitted: boolean): Promise<SequenceInput> {
    await this.ask(turn, JSON.stringify([turn, 'plan', input]), () => describePlan(input), submitted)
    return input
  }
}
