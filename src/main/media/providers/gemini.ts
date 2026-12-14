import { promises as fs } from 'node:fs'
import type { ImageInput, MediaReference } from '../contracts'
import { z } from 'zod'
import { MediaError } from '../files'
import { referencePrompt } from './prompt'
import type { Gateway } from './transport'
const imageResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({
                thought: z.boolean().optional(),
                inlineData: z.object({ mimeType: z.string(), data: z.string().max(90_000_000) }).optional(),
              })
            ),
          })
          .optional(),
      })
    )
    .optional(),
})

const endpoint = '/v3/gemini-image/v1beta1/models/gemini-3.1-flash-image:generateContent'
export async function generateImage(gateway: Gateway, input: ImageInput, refs: MediaReference[]) {
  const parts: unknown[] = [
    {
      text:
        'Generate an image based on the following description. Output only an image.\n\n' +
        referencePrompt(input.prompt, refs),
    },
  ]
  for (const ref of refs)
    parts.push({ inlineData: { mimeType: ref.mime, data: (await fs.readFile(ref.path)).toString('base64') } })
  const raw = await gateway.json(
    endpoint,
    {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        candidateCount: 1,
        imageConfig: { aspectRatio: input.aspectRatio ?? '16:9', imageSize: input.imageSize ?? '1K' },
      },
    },
    { timeout: 420000, maxBytes: 96 * 1024 * 1024, submission: true }
  )
  const parsed = imageResponseSchema.safeParse(raw)
  if (!parsed.success) throw new MediaError('生图响应格式无效', true)
  const image = parsed.data.candidates
    ?.flatMap((c) => c.content?.parts ?? [])
    .find((p) => !p.thought && p.inlineData)?.inlineData
  if (!image || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType))
    throw new MediaError('服务未返回图片，可能触发内容限制')
  const data = Buffer.from(image.data, 'base64')
  if (!data.length || data.length > 64 * 1024 * 1024) throw new MediaError('生成图片大小无效')
  return { data, mime: image.mimeType }
}
