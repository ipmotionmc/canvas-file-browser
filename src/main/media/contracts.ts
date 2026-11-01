import { z } from 'zod'
export type { MediaState, MediaJobView } from '@core/media'

const ratio = z.enum(['1:1', '3:4', '4:3', '9:16', '16:9', '21:9'])
const common = {
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).describe('Stable ID for this intended generation; reuse on retries.'),
  prompt: z.string().trim().min(1).max(12000),
  references: z.array(z.string().min(1).max(1000)).max(15).optional(),
  outputPath: z.string().min(1).max(1000).describe('New project-relative output file. Existing files are never overwritten.'),
  aspectRatio: ratio.optional(),
}
export const imageSchema = z.object({ ...common, imageSize: z.enum(['1K', '2K', '4K']).optional() }).strict()
export const videoSchema = z.object({
  ...common,
  mode: z.enum(['text', 'reference']),
  durationSeconds: z.number().int().min(5).max(15),
  generateAudio: z.boolean().optional(),
}).strict()
export const statusSchema = z.object({ jobId: z.string().uuid(), waitSeconds: z.number().int().min(0).max(30).optional() }).strict()
export const capabilitySchema = z.object({}).strict()
export const schemas = { media_capabilities: capabilitySchema, media_generate_image: imageSchema, media_generate_video: videoSchema, media_job_status: statusSchema }
export type MediaToolName = keyof typeof schemas
export type ImageInput = z.infer<typeof imageSchema>
export type VideoInput = z.infer<typeof videoSchema>
export interface MediaReference { path: string; relativePath: string; mime: string; kind: 'image' | 'video' | 'audio'; bytes: number; duration?: number }
export interface MediaToolBridge {
  specs: { type: 'function'; name: MediaToolName; description: string; inputSchema: Record<string, unknown> }[]
  call(name: string, input: unknown): Promise<{ success: boolean; text: string }>
}
export const descriptions: Record<MediaToolName, string> = {
  media_capabilities: 'Inspect available image/video generators and limits. No secrets are returned.',
  media_generate_image: 'Create one real Nano Banana 2 image asynchronously. Relative image paths in prompt and references are resolved inside this project. Returns jobId; use media_job_status until terminal before claiming success.',
  media_generate_video: 'Create one real Seedance 2.0 video (720p, 5–15 seconds). text mode needs no references; reference mode supports ordered images/videos/audio, including relative paths in prompt. No first/last-frame mode. Returns jobId; poll media_job_status.',
  media_job_status: 'Read a job owned by this session. waitSeconds up to 30 waits for progress/terminal state. Only succeeded means outputPath exists. Do not resubmit a running or uncertain job.',
}
export const MEDIA_INSTRUCTIONS = '本客户端提供 media_capabilities、media_generate_image、media_generate_video、media_job_status（Claude 中带 mcp__canvas_media__ 前缀）。用户要求生图/生视频时直接使用这些工具，禁止自己查找密钥或改用 curl/脚本请求供应商。先查询能力。参考素材用会话目录内的相对路径，含空格的路径用反引号包裹。requestId 是一次生成的稳定标识，重试必须复用；提交后用 media_job_status(waitSeconds:30) 等待，只有 succeeded 才能告知生成成功。一次提交只生成一个文件，写分镜表时使用返回的 outputPath。视频仅支持文生视频和多模态参考，不支持首尾帧。不要把生成计划当作生成结果。'
