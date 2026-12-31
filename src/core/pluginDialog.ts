import { z } from 'zod'

/** A page of an extension over the whole window: how it opens. */
export const dialogOptions = z.strictObject({
  title: z.string().min(1).max(200), width: z.number().min(200).max(4000).optional(), height: z.number().min(160).max(4000).optional(),
  /** It covers the window from the start, because the user had it so before. */
  filled: z.boolean().optional(),
  /** Added to the address of the page. */
  query: z.record(z.string().max(40), z.string().max(200)).optional(),
})
export type DialogOptions = z.infer<typeof dialogOptions>
/** What its title bar shows now. */
export const dialogState = z.strictObject({
  title: z.string().max(200).optional(), status: z.string().max(60).optional(), tone: z.enum(['warn', 'bad']).optional(),
  actions: z.strictObject({ id: z.string().min(1).max(60), label: z.string().min(1).max(20), primary: z.boolean().optional(), disabled: z.boolean().optional() }).array().max(4).optional(),
})
export type DialogState = z.infer<typeof dialogState>

/** A text the user edits there. `note` is shown until something is changed. */
export const textOptions = dialogOptions.pick({ title: true, width: true, height: true }).extend({ text: z.string().max(4 * 1024 * 1024), note: z.string().max(60).optional(), readonly: z.boolean().optional() })
export type TextOptions = z.infer<typeof textOptions>

/** Sizes are meant for a window of 1440 by 900. A larger one shows it larger, a smaller one keeps some room around it. */
export function dialogSize({ width = 720, height = 520 }: Pick<DialogOptions, 'width' | 'height'>, windowWidth: number, windowHeight: number) {
  const scale = Math.max(1, Math.min(1.6, windowWidth / 1440, windowHeight / 900))
  return { width: Math.round(Math.min(width * scale, windowWidth * .92)), height: Math.round(Math.min(height * scale, windowHeight * .86)) }
}

/**
 * Which messages the window hands on between the two pages. Those with `bohu` are between a page and the window: the
 * greeting of an extension names its secret, and what connects a page must only ever come from the window itself.
 */
export const mayPass = (data: unknown) => {
  const kind = data && typeof data === 'object' ? (data as { bohu?: unknown }).bohu : undefined
  return kind === undefined || kind === 'extension'
}
