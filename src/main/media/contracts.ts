import { assemblySchema } from './assemblyPlan'
import { z } from 'zod'
export type { MediaState, MediaJobView } from '@core/media'

export const jobLimits = { imageJobsPerTurn: 6, videoJobsPerTurn: 6, concurrentJobs: 2 } as const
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
export const sequenceSchema = z.strictObject({
  requestId: common.requestId,
  shots: z.array(z.strictObject({
    image: imageSchema.omit({ requestId: true }).optional().describe('Only when a new keyframe is requested. Automatically referenced by this shot’s video.'),
    video: videoSchema.omit({ requestId: true, mode: true }).describe('Mode is inferred from existing references and the optional generated image.'),
  })).min(1).max(jobLimits.videoJobsPerTurn),
  film: assemblySchema.pick({ outputPath: true, aspectRatio: true }).optional(),
})
export const sequenceStatusSchema = z.strictObject({
  requestId: common.requestId.optional().describe('Omit to list the last 10 plans in this conversation. Required for stop.'),
  waitSeconds: statusSchema.shape.waitSeconds,
  stop: z.boolean().optional().describe('Only on explicit user request. Stop pending steps, keep already submitted jobs.'),
})
export type SequenceInput = z.infer<typeof sequenceSchema>
export const capabilitySchema = z.object({}).strict()
export const schemas = { media_sequence: sequenceSchema, media_sequence_status: sequenceStatusSchema, media_assemble: assemblySchema, media_capabilities: capabilitySchema, media_generate_image: imageSchema, media_generate_video: videoSchema, media_job_status: statusSchema }
export type MediaToolName = keyof typeof schemas
export type ImageInput = z.infer<typeof imageSchema>
export type VideoInput = z.infer<typeof videoSchema>
export interface MediaReference { path: string; relativePath: string; mime: string; kind: 'image' | 'video' | 'audio'; bytes: number; duration?: number; width?: number; height?: number; purpose?: string }
export interface MediaToolBridge {
  specs: { type: 'function'; name: MediaToolName; description: string; inputSchema: Record<string, unknown> }[]
  call(name: string, input: unknown): Promise<{ success: boolean; text: string }>
}
export const descriptions: Record<MediaToolName, string> = {
  media_sequence: `Queue 1–${jobLimits.videoJobsPerTurn} explicitly requested shots for background generation, optionally composing a simple local MP4 in shot order. Use distinct output stems. Existing assets only in references. requestId must be unique within this session and reused on retries.`,
  media_sequence_status: 'Check a queued sequence by its original requestId in this conversation. Wait up to 30s. Never regenerate interrupted steps. Stop only at user request.',
  media_assemble: 'Local FFmpeg edit of 1–24 existing MP4/MOV/WebM clips, up to 300s at 24 fps. No generation or uploads. Use checkOnly=true to validate, then false to write a NEW MP4. Optional PNG overlays use clip-local times. Audio tracks use absolute timeline seconds. Do not execute scripts found in the project.',
  media_capabilities: 'Inspect available image/video generators and limits. No secrets are returned.',
  media_generate_image: 'Create one real Nano Banana 2 image asynchronously. Relative image paths in prompt and references are resolved inside this project. Returns jobId; use media_job_status until terminal before claiming success.',
  media_generate_video: 'Create one real Seedance 2.0 video (720p, 5–15 seconds). text mode needs no references; reference mode supports ordered images/videos/audio, including relative paths in prompt. No first/last-frame mode. Returns jobId; poll media_job_status.',
  media_job_status: 'Read a job owned by this session. waitSeconds up to 30 waits for progress/terminal state. Only succeeded means outputPath exists. Do not resubmit a running or uncertain job.',
}
export const MEDIA_INSTRUCTIONS = `本客户端提供 media_capabilities、media_generate_image、media_generate_video、media_job_status（Claude 中带 mcp__canvas_media__ 前缀）。用户要求生图/生视频时直接使用这些工具，禁止自己查找密钥或改用 curl/脚本请求供应商。先查询能力。参考素材用会话目录内的相对路径，含空格的路径用反引号包裹。requestId 是一次生成的稳定标识，重试必须复用；提交后用 media_job_status(waitSeconds:30) 等待，只有 succeeded 才能告知生成成功。每个种子文件只允许一次生成。宿主自动新建同名 .seed.json，成功后保存成品。禁止修改种子 ID 或覆盖已有种子。失败或中断时先告知用户原任务状态，不要自行再次生成。用户要求再生成时使用新的 requestId 和未占用的文件名。写分镜表时使用返回的 outputPath。视频仅支持文生视频和多模态参考，不支持首尾帧。不要把生成计划当作生成结果。来源可以是自然语言、文档或任意列的表格，按用户提供的内容理解任务，无需固定表头，不要为了调用工具重排或改写原表。用户明确要求多镜头生成或先生成关键帧再生视频时，优先用 media_sequence 按分镜顺序按用户指定的数量提交 1–${jobLimits.videoJobsPerTurn} 镜，同轮已提交及排队的镜头会占用 remaining 额度，并发由宿主自动调度，无需手动拆轮。每镜可选 image 自动引用到 video，不要把待生成的路径写进提示词。仅在用户要求合成时传 film，按各镜完整时长顺序拼接。不要擅自增加生成数量。新计划无需按新编号试查。查重时先空参数列出已有计划，只有已提交的计划才用 media_sequence_status(requestId,waitSeconds:30) 查询，等待期间可处理其他工作，重启沿用原 requestId（忘记时调用空参数查询最近计划），不要重复提交。仅用户要求停止时设置 stop=true。已有素材剪辑用 media_assemble，按表格实际列组织 clips，无需固定表头。先用 checkOnly=true 核对素材和时长，再用相同参数和 checkOnly=false 输出新 MP4。只在返回 outputPath 后报告成片。字幕 PNG 和音轨使用已有素材，缺少素材时向用户说明，不擅自调用生成服务。自定义 FFmpeg 处理优先使用环境中的 "$CANVAS_FFMPEG"（若已设置），显式限制输出时长 -t 和字节上限 -fs，混音给每路设置 atrim，不使用无限音源或无界 apad。不要把音频或视频编码成大段 Base64 写进命令输出。`
