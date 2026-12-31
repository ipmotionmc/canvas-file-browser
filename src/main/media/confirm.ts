import type { AgentQuestion } from '@core/agent'
import { AUTO_DURATION, defaultModel, defaultRatio, mediaModel, modelQuality, ratiosAt, type MediaKind } from '@core/mediaModels'
import { groupCost, type MediaPrices } from '@core/mediaPrice'
import { type AudioInput, type ImageInput, type SequenceInput, type VideoInput } from './contracts'
import { MediaError } from './files'

/** One job as it will be sent: what it is charged for. */
export interface GenerationJob { model: string; size: string; quality?: string; seconds?: number }
/** What the agent is about to generate, told to the user before it is paid for: one job, or the pictures or videos of a shot plan. */
export interface GenerationGroup {
  kind: MediaKind
  count: number
  prompt: string
  references: string[]
  model: string
  aspectRatio?: string
  size?: string
  quality?: string
  durationSeconds?: number
  generateAudio?: boolean
  /** Settings the shots of a plan differ in. */
  mixed?: (typeof shown)[number][]
  jobs: GenerationJob[]
}
/** The user's answer: go ahead, maybe for the rest of the turn, or not, maybe with what they wrote instead. */
export interface ConfirmAnswer { approved: boolean; allowForTurn?: boolean; note?: string }
/** Asks the user, with the same question card agents use, whether to pay for what the agent is about to generate. */
export type Confirm = (groups: GenerationGroup[]) => Promise<ConfirmAnswer>

type Single = ImageInput | VideoInput | AudioInput
const shown = ['model', 'aspectRatio', 'size', 'quality', 'durationSeconds', 'generateAudio'] as const

/** The picture shape used when none was picked: 16:9 where the size allows it. */
export function imageRatio(model: string, size: string) {
  const shapes = ratiosAt(mediaModel(model)!, size)
  return shapes.includes('16:9') ? '16:9' : shapes.find(s => s !== 'auto') ?? shapes[0]
}

/** Every setting as it will be sent, defaults filled in, so the user sees what they pay for. */
export function describe(kind: MediaKind, input: Single, count = 1): GenerationGroup {
  const model = ('model' in input && input.model) || defaultModel[kind]
  const base = { kind, count, prompt: input.prompt, references: input.references ?? [], model }
  if (kind === 'audio') return { ...base, jobs: [{ model, size: (input.references ?? []).some(r => /\.(mp4|mov|webm)$/i.test(r)) ? 'video' : 'text' }] }
  if ('mode' in input || kind === 'video') {
    const v = input as VideoInput
    const size = v.resolution ?? '720p', ratio = v.aspectRatio ?? defaultRatio(model, v.mode)
    return { ...base, aspectRatio: ratio, size, durationSeconds: v.durationSeconds, generateAudio: v.generateAudio ?? true, jobs: [{ model, size, seconds: v.durationSeconds }] }
  }
  const i = input as ImageInput
  const size = i.imageSize ?? '1K', ratio = i.aspectRatio ?? imageRatio(model, size), quality = modelQuality(mediaModel(model)!, i.quality)
  return { ...base, aspectRatio: ratio, size, quality, jobs: [{ model, size, quality }] }
}

/** A shot plan is told as up to two groups, its pictures and its videos, priced shot by shot. */
export function describePlan(input: SequenceInput): GenerationGroup[] {
  const groups: GenerationGroup[] = []
  const group = (all: GenerationGroup[], prompts: string[]) => {
    if (!all.length) return
    const first = all[0]
    const mixed = shown.filter(key => all.some(g => g[key] !== first[key]))
    groups.push({ ...first, count: all.length, prompt: all.length === 1 ? first.prompt : prompts.map((p, n) => `${n + 1}. ${p}`).join('\n'),
      references: [...new Set(all.flatMap(g => g.references))], jobs: all.flatMap(g => g.jobs), ...(mixed.length && { mixed }) })
  }
  const images = input.shots.flatMap(s => s.image ? [s.image] : [])
  group(images.map(i => describe('image', { ...i, requestId: input.requestId })), images.map(i => i.prompt))
  group(input.shots.map(s => describe('video', { ...s.video, requestId: input.requestId, mode: s.image || s.video.references?.length ? 'reference' : 'text' })),
    input.shots.map(s => s.video.prompt))
  return groups
}

export const CONFIRM = '确认生成', CONFIRM_TURN = '确认，本轮不再询问', CANCEL = '取消'
const names = { image: '图片', video: '视频', audio: '音频' } as const
const units = { image: '张', video: '段', audio: '段' } as const
const qualities: Record<string, string> = { low: '低质量', medium: '中质量', high: '高质量' }
const credits = (n: number) => n.toLocaleString('zh-CN') + ' 积分'

/** One line per group: what it is, with what, and what it costs. */
function line(g: GenerationGroup, prices: MediaPrices | undefined) {
  const various = (key: (typeof shown)[number], text?: string) => g.mixed?.includes(key) ? '各镜不同' : text
  const seconds = g.kind !== 'video' ? undefined : g.mixed?.includes('durationSeconds')
    ? '共 ' + g.jobs.reduce((n, j) => n + Math.max(0, j.seconds ?? 0), 0) + ' 秒'
    : g.durationSeconds === AUTO_DURATION ? '时长自动' : g.durationSeconds + ' 秒'
  const parts = [`${names[g.kind]} ${g.count} ${units[g.kind]}`, various('model', mediaModel(g.model)?.label ?? g.model),
    g.kind !== 'audio' && various('size', g.size === '4k' || g.size === '2k' ? g.size.toUpperCase() : g.size),
    g.quality && various('quality', qualities[g.quality] ?? g.quality), g.kind !== 'audio' && various('aspectRatio', g.aspectRatio === 'auto' ? '自适应画幅' : g.aspectRatio),
    seconds, g.kind === 'video' && various('generateAudio', g.generateAudio === false ? '无声' : '含声音')].filter(Boolean)
  const cost = groupCost(prices, g)
  // A track is held at its longest and charged for the minutes it runs.
  const longest = g.kind === 'audio' && cost && !('total' in cost) ? `，最长 ${AUDIO_MINUTES} 分钟，最多 ${credits(cost.rate * AUDIO_MINUTES * g.count)}` : ''
  const price = !cost ? '' : 'total' in cost ? `（${credits(cost.total)}）` : `（${credits(cost.rate)}/${cost.per === 'second' ? '秒' : '分钟'}，按实际时长${longest}）`
  return parts.join(' · ') + price
}

/** The longest track Seed Audio makes, which the generation service holds credits for until it is done. */
export const AUDIO_MINUTES = 6

export const PROMPT_OK = '可以'

/** The step before paying: whether the prompt is right, since it decides the result most. Changing it ends there: nothing is
 * paid, the agent rewrites it. Which model makes it is between the user and the agent, and is not asked here. */
export function promptQuestion(groups: GenerationGroup[]): { detail: string; question: AgentQuestion } {
  // The prompt is shown whole, each group under its kind when a plan has pictures and videos.
  const prompt = groups.length > 1 ? groups.map(g => `${names[g.kind]}：\n${g.prompt}`).join('\n\n') : groups[0]?.prompt ?? ''
  const refs = [...new Set(groups.flatMap(g => g.references))]
  return {
    detail: (prompt.length > 12000 ? prompt.slice(0, 12000) + '…' : prompt) + (refs.length ? '\n\n参考：' + refs.join('、') : ''),
    question: { id: 'prompt', header: '提示词', question: groups.length > 1 || groups[0]?.count > 1 ? '这些提示词可以吗？' : '提示词这样写可以吗？',
      options: [{ label: PROMPT_OK, recommended: true, description: '按这个提示词生成' }],
      other: true, otherEnds: true, otherLabel: '改一改', otherHint: '说说哪里要改，智能体改好后会再请你确认', otherPlaceholder: '比如：马换成白马，背景改成雪地' },
  }
}

/** Whether to go on to the cost, or back to the agent with what the user wants changed. */
export function promptAnswer(approved: boolean, picked: string[] | undefined): ConfirmAnswer {
  const prompt = picked?.[0]?.trim()
  if (approved && prompt && prompt !== PROMPT_OK) return { approved: false, note: prompt.slice(0, 2000) }
  return { approved }
}

/** The last step before paying, what it costs and what is left after. */
export function costQuestion(groups: GenerationGroup[], prices: MediaPrices | undefined, balance?: number): AgentQuestion {
  const costs = groups.map(g => groupCost(prices, g))
  const total = costs.every(c => c && 'total' in c) ? costs.reduce((n, c) => n + (c && 'total' in c ? c.total : 0), 0) : undefined
  // The balance is told only when it is known and the generation is paid with credits.
  const known = balance !== undefined && balance >= 0 && costs.some(Boolean)
  const short = known && total !== undefined && total > balance
  const question = total !== undefined
    ? short ? `将扣 ${credits(total)}，余额只有 ${credits(balance!)}，不够这次生成。`
      : known ? `将扣 ${credits(total)}，余额 ${balance!.toLocaleString('zh-CN')} → ${credits(balance! - total)}。确认生成吗？` : `将扣 ${credits(total)}，确认生成吗？`
    : costs.some(Boolean) ? `按实际时长扣积分${known ? `，当前余额 ${credits(balance!)}` : ''}，确认生成吗？` : '确认生成吗？'
  return { id: 'generation', header: '扣费', question, options: [
    { label: CONFIRM, ...(!short && { recommended: true }), description: groups.map(g => line(g, prices)).join('；') },
    { label: CONFIRM_TURN, description: '这一轮后面的生成直接提交' },
    { label: CANCEL, ...(short && { recommended: true }), description: short ? '余额不够，提交也会被拒绝，不扣费' : '不提交，不扣费' },
  ] }
}

export function costAnswer(approved: boolean, picked: string[] | undefined): ConfirmAnswer {
  const answer = picked?.[0]?.trim()
  if (approved && answer === CONFIRM) return { approved: true }
  if (approved && answer === CONFIRM_TURN) return { approved: true, allowForTurn: true }
  return { approved: false }
}

export const cancelled = (note?: string) => new MediaError('用户取消了这次生成，未提交，未扣费。' + (note ? `用户说：「${note}」` : ''))

/** Asks once per request: the agent repeating a request it already had confirmed, or already sent, is not asked again. */
export class Confirmations {
  private answered = new Set<string>()
  private turns = new Set<string>()
  constructor(private confirm?: Confirm) {}
  private async ask(turn: string, key: string, groups: () => GenerationGroup[], submitted: boolean) {
    if (!this.confirm || submitted || this.turns.has(turn) || this.answered.has(key)) return
    const answer = await this.confirm(groups())
    if (!answer.approved) throw cancelled(answer.note)
    if (answer.allowForTurn) this.turns.add(turn)
    this.answered.add(key)
  }
  single(turn: string, kind: MediaKind, input: Single, submitted: boolean) {
    return this.ask(turn, JSON.stringify([turn, kind, input]), () => [describe(kind, input)], submitted)
  }
  plan(turn: string, input: SequenceInput, submitted: boolean) {
    return this.ask(turn, JSON.stringify([turn, 'plan', input]), () => describePlan(input), submitted)
  }
}
