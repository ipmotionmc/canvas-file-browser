import { promises as fs } from 'node:fs'
import type { ImageInput, MediaReference } from '../contracts'
import { z } from 'zod'
import { MediaError } from '../files'
import { referencePrompt } from './prompt'
import type { Gateway } from './transport'
import { defaultModel } from '@core/mediaModels'
import type { Channel } from './contracts'
import { upstreamModel } from './routes'
const imageResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({
                thought: z.boolean().nullish(),
                inlineData: z.object({ mimeType: z.string().nullish(), data: z.string().max(90_000_000).nullish() }).nullish(),
                // Novita sometimes answers with a signed link instead of inline data.
                fileData: z.object({ mimeType: z.string().nullish(), fileUri: z.string().nullish() }).nullish(),
              })
            ),
          })
          .optional(),
      })
    )
    .optional(),
})

export async function generateImage(gateway: Gateway, channel: Channel, input: ImageInput, refs: MediaReference[], download: (url: string) => Promise<{ data: Uint8Array; mime: string }>) {
  const model = upstreamModel(channel, input.model ?? defaultModel.image)
  const ratio = input.aspectRatio ?? '16:9'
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
    `/v3/gemini-image/v1beta1/models/${model}:generateContent`,
    {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        candidateCount: 1,
        imageConfig: { ...(ratio !== 'auto' && { aspectRatio: ratio }), imageSize: input.imageSize ?? '1K' },
        ...(input.thinking && { thinkingConfig: { thinkingLevel: 'HIGH' } }),
      },
      ...(input.search && { tools: [{ googleSearch: {} }] }),
    },
    { timeout: 420000, maxBytes: 96 * 1024 * 1024, submission: true }
  )
  const parsed = imageResponseSchema.safeParse(raw)
  if (!parsed.success) throw new MediaError('生图响应格式无效', true)
  const image = parsed.data.candidates
    ?.flatMap((c) => c.content?.parts ?? [])
    .find((p) => !p.thought && (p.inlineData?.data || p.fileData?.fileUri))
  if (image?.fileData?.fileUri) return download(image.fileData.fileUri)
  const inline = image?.inlineData, mime = inline?.mimeType || 'image/png'
  if (!inline?.data || !['image/png', 'image/jpeg', 'image/webp'].includes(mime))
    throw new MediaError('服务未返回图片，可能触发内容限制')
  const data = Buffer.from(inline.data, 'base64')
  if (!data.length || data.length > 64 * 1024 * 1024) throw new MediaError('生成图片大小无效')
  return { data, mime }
}
