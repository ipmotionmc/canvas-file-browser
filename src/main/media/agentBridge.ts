import { mediaModels, offeredDefault } from '@core/mediaModels'
import { randomUUID } from 'node:crypto'
import { assemblySchema, type AssemblyPlan } from './assemblyPlan'
import type { AssemblyResult } from './assembly'
import { z } from 'zod'
import { MediaError } from './files'
import { referenceImageLimits } from './providers/referenceImage'
import {
  jobLimits,
  descriptions,
  schemas,
  imageSchema,
  videoSchema,
  audioSchema,
  statusSchema,
  transcribeSchema,
  type SequenceInput,
  type ImageInput,
  type VideoInput,
  type AudioInput,
  type MediaJobView,
  type MediaToolBridge,
} from './contracts'

export interface AssemblyContext {
  signal: AbortSignal
  report(id: string, state: 'running' | 'failed' | 'completed', text: string, file?: string): void
  /** Media credits left, when signed in. */
  balance?: () => Promise<number | undefined>
}

interface SessionActions {
  assemble(plan: AssemblyPlan, progress: (text: string) => void): Promise<AssemblyResult>
  remaining(): { images: number; videos: number; audio: number }
  assemblyAvailable(): Promise<boolean>
  report?: AssemblyContext['report']
  capabilities(): (import('@core/referenceVideo').MediaCapabilities & { reason?: string; balance?: number }) | Promise<import('@core/referenceVideo').MediaCapabilities & { reason?: string; balance?: number }>
  sequence(input: SequenceInput): Promise<unknown>
  sequenceStatus(input: z.infer<typeof schemas.media_sequence_status>): Promise<unknown>
  image(input: ImageInput): Promise<MediaJobView>
  video(input: VideoInput): Promise<MediaJobView>
  audio(input: AudioInput): Promise<MediaJobView>
  status(id: string, waitSeconds: number): Promise<MediaJobView>
  transcribe(input: z.infer<typeof transcribeSchema>): Promise<import('./transcripts').TranscriptState>
}

// The caller binds the session and root. Neither is accepted from model arguments.
export function createMediaBridge(actions: SessionActions): MediaToolBridge {
  return {
    specs: Object.entries(schemas).map(([name, schema]) => ({
      type: 'function' as const,
      name: name as keyof typeof schemas,
      description: descriptions[name as keyof typeof schemas],
      inputSchema: z.toJSONSchema(schema) as Record<string, unknown>,
    })),
    call: async (name, input) => {
      const id = name === 'media_assemble' ? 'film-' + randomUUID() : undefined
      try {
        let value: unknown
        if (name === 'media_capabilities') {
          schemas.media_capabilities.parse(input)
          const { referenceVideo, ...capabilities } = await actions.capabilities()
          value = {
            ...capabilities,
            assembly: await actions.assemblyAvailable(),
            models: mediaModels.filter((m) => !capabilities.models || capabilities.models.includes(m.id))
              .map(({ upstream: _, ...model }) => ({ ...model, default: model.id === offeredDefault(model.kind, capabilities.models) })),
            videoLimits: {
              modes: ['text', 'reference', 'frames'],
              referenceImage: referenceImageLimits,
              referenceVideo,
            },
            limits: jobLimits,
            remaining: actions.remaining(),
            paths:
              'Relative to this session directory; quote paths containing spaces with backticks. Existing outputs are never overwritten.',
          }
        } else if (name === 'media_sequence') {
          value = await actions.sequence(schemas.media_sequence.parse(input))
        } else if (name === 'media_sequence_status') {
          value = await actions.sequenceStatus(schemas.media_sequence_status.parse(input))
        } else if (id) {
          const result = await actions.assemble(assemblySchema.parse(input), (text) =>
            actions.report?.(id, 'running', text)
          )
          const details =
            result.clips +
            ' 镜 · ' +
            Number(result.durationSeconds.toFixed(2)) +
            ' 秒 · ' +
            result.width +
            ' × ' +
            result.height
          actions.report?.(
            id,
            'completed',
            result.checked ? '素材检查通过 · ' + details : details,
            result.outputPath
          )
          value = result
        } else if (name === 'media_generate_image') value = await actions.image(imageSchema.parse(input))
        else if (name === 'media_generate_audio') value = await actions.audio(audioSchema.parse(input))
        else if (name === 'media_generate_video') value = await actions.video(videoSchema.parse(input))
        else if (name === 'media_transcribe') value = await actions.transcribe(transcribeSchema.parse(input))
        else if (name === 'media_job_status') {
          const args = statusSchema.parse(input)
          value = await actions.status(args.jobId, args.waitSeconds ?? 0)
        } else throw new MediaError('未知媒体工具')
        return { success: true, text: JSON.stringify(value) }
      } catch (error) {
        if (id) {
          const message =
            error instanceof MediaError
              ? error.message
              : error instanceof z.ZodError
                ? '剪辑参数无效，请核对 ' +
                  error.issues
                    .slice(0, 4)
                    .map((issue) => issue.path.join('.') || '时间线')
                    .join('、')
                : '合成未完成，请检查项目文件、输出目录和本机 FFmpeg'
          actions.report?.(id, 'failed', message)
          return { success: false, text: JSON.stringify({ error: message, ...(error instanceof MediaError && error.detail && { detail: error.detail }) }) }
        }
        return {
          success: false,
          text: JSON.stringify({
            error:
              error instanceof MediaError
                ? error.message
                : error instanceof z.ZodError
                  ? name === 'media_job_status'
                    ? '请使用生成结果中完整的 jobId（UUID）和 0 至 30 的整数 waitSeconds，不要使用 requestId 或重新提交生成'
                    : '工具参数不符合约定，请检查字段、时长和输出路径'
                  : '媒体工具处理失败，请检查宿主配置；未返回供应商原始错误',
            // The provider's own code and message, so the agent can tell the person why.
            ...(error instanceof MediaError && error.detail && { detail: error.detail }),
          }),
        }
      }
    },
  }
}
