import { z } from 'zod'

export const creativePlan = z.strictObject({
  action: z.enum(['reply', 'storyboard', 'image', 'video', 'sequence']),
  title: z.string().max(64),
  answer: z.string().max(6000),
  shots: z
    .array(
      z.strictObject({ time: z.string().max(80), visual: z.string().max(2000), motion: z.string().max(1000) })
    )
    .max(16),
  imagePrompt: z.string().max(6000),
  videoPrompt: z.string().max(6000),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']),
  duration: z.number().int().min(5).max(15),
  generateAudio: z.boolean(),
  useLastImage: z.boolean(),
})
export type CreativePlan = z.infer<typeof creativePlan>
export interface Delivery {
  id: string
  path: string
  kind: 'storyboard' | 'image' | 'video'
}
export type CreativeStep = { kind: 'plan' | Delivery['kind']; startedAt: number }
export interface CreativeRun {
  status: 'running' | 'completed' | 'failed' | 'stopped'
  stage: string
  /** Started work only, independent of provider status messages. */
  steps?: CreativeStep[]
  action?: CreativePlan['action']
  video?: Pick<CreativePlan, 'duration' | 'generateAudio'>
  title?: string
  answer?: string
  outputs: Delivery[]
  error?: string
  updatedAt: number
}
export interface PlannerInput {
  replyLanguage?: import('./preferences').Locale
  text: string
  history: { user: string; assistant?: string; outputs: string[] }[]
  reference?: string
}

export function imageMentions(text: string) {
  return Array.from(text.matchAll(/@「([^」]+)」|@([^@\s，。！？、]+?\.(?:png|jpe?g|webp))/gi), (m) => ({
    name: m[1] ?? m[2],
    from: m.index!,
    to: m.index! + m[0].length,
  }))
}

export function imageQuery(value: string, caret: number) {
  const text = value.slice(0, caret)
  const match = text.match(/@([^@\n「」]{0,90})$/)
  if (!match || imageMentions(match[0]).length || /[a-z0-9_.+-]$/i.test(text.slice(0, match.index))) return
  return { from: caret - match[0].length, to: caret, value: match[1] }
}
