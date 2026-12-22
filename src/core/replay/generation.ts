import { z } from 'zod'
import { id } from './validation'

// Public playback facts. A replay cannot be converted to a provider receipt or a live seed.
const path = z
  .string()
  .max(1500)
  .refine((p) => !/[:\\\x00-\x1f]/.test(p) && p.split('/').every((s) => s && s !== '..' && s !== '.'))
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const generationSchema = z.strictObject({
  jobId: z.string().refine(id),
  kind: z.enum(['image', 'video', 'audio']),
  phase: z.string().max(500),
  state: z.enum(['preparing', 'submitted', 'running', 'succeeded', 'failed', 'interrupted']),
  outputPath: path,
  outputHash: hash.optional(),
  recipe: z
    .strictObject({
      model: z.string().max(100),
      prompt: z.string().max(12000),
      ratio: z.string().max(20),
      size: z.string().max(20),
      seconds: z.number().int().min(1).max(300).optional(),
      references: z.array(z.strictObject({ path, hash: hash.optional() })).max(50),
    })
    .optional(),
})
export type GenerationFact = z.infer<typeof generationSchema>
