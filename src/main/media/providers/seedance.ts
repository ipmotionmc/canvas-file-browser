import { stageAssets } from './assets'
import type { VideoInput, MediaReference } from '../contracts'
import type { ReferenceStore } from '../storage'
import type { Channel, VideoPoll } from './contracts'
import { routes, upstreamModel } from './routes'
import { defaultRatio, legacyModel, mediaModel } from '@core/mediaModels'
import { rejectionReason } from './rejection'
import { z } from 'zod'
import { MediaError } from '../files'
import { referencePrompt } from './prompt'
import type { Gateway } from './transport'
const taskSchema = z.object({ id: z.string().min(1).max(200) })
const taskStatusSchema = z.object({
  status: z.enum([
    'queued',
    'pending',
    'running',
    'processing',
    'succeeded',
    'failed',
    'expired',
    'cancelled',
  ]),
  content: z.object({ video_url: z.string().url().optional(), last_frame_url: z.string().nullish() }).nullish(),
  error: z.object({ code: z.string().nullish() }).nullish(),
})
export class Seedance {
  constructor(
    private gateway: Gateway,
    private channel: Channel,
    private store?: ReferenceStore
  ) {}
  async video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void) {
    const frames = input.mode === 'frames'
    // Keys on this computer run Seedance only; the request names its model before it gets here.
    const id = input.model ?? legacyModel.video
    const model = upstreamModel(this.channel, id)
    const ratio = input.aspectRatio ?? defaultRatio(id, input.mode)
    const content: unknown[] = [{ type: 'text', text: referencePrompt(input.prompt, refs, frames) }]
    content.push(...(await stageAssets(this.gateway, routes[this.channel].assets, this.store, refs, frames, progress)))
    progress(`正在提交 ${mediaModel(id)!.label} 视频任务`)
    const result = taskSchema.safeParse(
      await this.gateway.json(
        routes[this.channel].tasks,
        {
          model,
          content,
          ratio: ratio === 'auto' ? 'adaptive' : ratio,
          duration: input.durationSeconds,
          resolution: input.resolution ?? '720p',
          generate_audio: input.generateAudio ?? true,
          watermark: false,
          // With an adaptive shape the prompt may also ask to edit or extend a clip. A fixed shape rules that
          // out, so saying so turns a late failure into an early one. Older models reject the field.
          ...(ratio !== 'auto' && mediaModel(id)?.infersTask && refs.some((r) => r.kind === 'video') && { omni_reference_task_type: 'reference' }),
          ...(input.returnLastFrame && { return_last_frame: true }),
        },
        { submission: true }
      )
    )
    if (!result.success) throw new MediaError('视频提交响应无效；请勿重复提交', true)
    return result.data.id
  }
  async poll(id: string, signal?: AbortSignal): Promise<VideoPoll> {
    const parsed = taskStatusSchema.safeParse(
      await this.gateway.json(routes[this.channel].tasks + '/' + encodeURIComponent(id), undefined, { signal })
    )
    if (!parsed.success) throw new MediaError('视频任务状态响应无效')
    if (parsed.data.status === 'succeeded') {
      if (!parsed.data.content?.video_url) throw new MediaError('视频已完成但缺少下载地址')
      return { state: 'succeeded', url: parsed.data.content.video_url, lastFrameUrl: parsed.data.content.last_frame_url ?? undefined }
    }
    if (!['failed', 'expired', 'cancelled'].includes(parsed.data.status)) return { state: 'running' }
    return { state: 'failed', reason: rejectionReason(parsed.data.error?.code) }
  }
}
