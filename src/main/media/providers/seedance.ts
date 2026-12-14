import { stageAssets } from './assets'
import type { VideoInput, MediaReference } from '../contracts'
import type { ReferenceStore } from '../storage'
import type { Channel, VideoPoll } from './contracts'
import type { routes } from './routes'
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
  content: z.object({ video_url: z.string().url().optional() }).optional(),
})
export class Seedance {
  constructor(
    private gateway: Gateway,
    private route: (typeof routes)[Channel],
    private store?: ReferenceStore
  ) {}
  async video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void) {
    const content: unknown[] = [{ type: 'text', text: referencePrompt(input.prompt, refs) }]
    content.push(...(await stageAssets(this.gateway, this.route.assets, this.store, refs, progress)))
    progress('正在提交 Seedance 2.0 视频任务')
    const result = taskSchema.safeParse(
      await this.gateway.json(
        this.route.tasks,
        {
          model: this.route.videoModel,
          content,
          ratio: input.aspectRatio ?? '16:9',
          duration: input.durationSeconds,
          resolution: '720p',
          generate_audio: input.generateAudio ?? true,
          watermark: false,
        },
        { submission: true }
      )
    )
    if (!result.success) throw new MediaError('视频提交响应无效；请勿重复提交', true)
    return result.data.id
  }
  async poll(id: string, signal?: AbortSignal): Promise<VideoPoll> {
    const parsed = taskStatusSchema.safeParse(
      await this.gateway.json(this.route.tasks + '/' + encodeURIComponent(id), undefined, { signal })
    )
    if (!parsed.success) throw new MediaError('视频任务状态响应无效')
    if (parsed.data.status === 'succeeded') {
      if (!parsed.data.content?.video_url) throw new MediaError('视频已完成但缺少下载地址')
      return { state: 'succeeded', url: parsed.data.content.video_url }
    }
    return { state: ['failed', 'expired', 'cancelled'].includes(parsed.data.status) ? 'failed' : 'running' }
  }
}
