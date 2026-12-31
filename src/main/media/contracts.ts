import { assemblySchema } from './assemblyPlan'
import { z } from 'zod'
import { AUTO_DURATION, defaultModel, maxVideoSeconds, minVideoSeconds, modelIds, modelIssue, modelQualities, modelRatios, modelReferenceIssue, modelSizes, mostReferences, type MediaKind } from '@core/mediaModels'
export type { MediaState, MediaJobView } from '@core/media'

export const jobLimits = { imageJobsPerTurn: 6, videoJobsPerTurn: 6, audioJobsPerTurn: 6, concurrentJobs: 2 } as const
const common = {
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).describe('Stable ID for this intended generation; reuse on retries.'),
  prompt: z.string().trim().min(1).max(12000),
  references: z.array(z.string().min(1).max(1000)).max(mostReferences.video).optional(),
  outputPath: z.string().min(1).max(1000).describe('New project-relative output file. Existing files are never overwritten.'),
}
export const imageSchema = z.object({
  ...common,
  model: z.enum(modelIds('image')).optional(),
  aspectRatio: z.enum(modelRatios.image).optional().describe('auto lets the model choose. Default 16:9.'),
  imageSize: z.enum(modelSizes.image).optional(),
  quality: z.enum(modelQualities).optional().describe('Only for models that list qualities in media_capabilities. Price rises steeply with it; use the default unless the user asks.'),
  thinking: z.boolean().optional().describe('Slower, for complex layouts or text in the picture.'),
  search: z.boolean().optional().describe('Ground the picture in web search results. Only when current facts matter.'),
}).strict()
export const videoSchema = z.object({
  ...common,
  model: z.enum(modelIds('video')).optional().describe('Default pixverse-v7: lower cost, 3–60 seconds, always a fixed duration, frames mode takes a first frame only. Where the service does not offer it, the default is seedance-2.0. See media_capabilities for the offered models and their prices. The Seedance 2.5 and 2.6 families run up to 30 seconds, take more references and can edit or extend a clip.'),
  mode: z.enum(['text', 'reference', 'frames']).describe('frames: the first image opens the shot, an optional second image ends it (pixverse-v7 takes a first frame only).'),
  aspectRatio: z.enum(modelRatios.video).optional().describe('auto follows the input. Default 16:9. On the 2.5 and 2.6 families, frames mode and editing or extending a clip need auto.'),
  resolution: z.enum(modelSizes.video).optional().describe('Default 720p. Higher resolutions cost more; use them only when the user asks.'),
  durationSeconds: z.union([z.literal(AUTO_DURATION), z.number().int().min(minVideoSeconds).max(maxVideoSeconds)]).describe('Seedance 4–15, up to 30 on the 2.5 and 2.6 families; pixverse-v7 3–60. -1 lets the model decide (not pixverse-v7). Editing a clip on the 2.5 and 2.6 families needs -1.'),
  generateAudio: z.boolean().optional(),
  returnLastFrame: z.boolean().optional().describe('Also save the last frame as an image, to continue with the next shot.'),
}).strict()
const rate = z.number().int().min(-50).max(100).optional()
export const audioSchema = z.object({
  ...common,
  outputPath: common.outputPath.regex(/\.(mp3|wav)$/i, '音频输出使用 .mp3 或 .wav'),
  speechRate: rate.describe('-50 is about half speed, 100 about double.'),
  loudness: rate.describe('-50 is about half volume, 100 about double.'),
  pitch: z.number().int().min(-12).max(12).optional(),
  subtitles: z.boolean().optional().describe('Also save an SRT file of the spoken lines.'),
}).strict()
export const transcribeSchema = z.object({
  path: z.string().min(1).max(1000).describe('Recording or video inside the project, relative path.'),
  speakers: z.boolean().optional().describe('Tell speakers apart, for interviews and conversations. Best up to 2 hours.'),
  waitSeconds: z.number().int().min(0).max(45).optional(),
}).strict()
export const statusSchema = z.object({ jobId: z.string().uuid(), waitSeconds: z.number().int().min(0).max(30).optional() }).strict()
export const sequenceSchema = z.strictObject({
  requestId: common.requestId,
  shots: z.array(z.strictObject({
    image: imageSchema.omit({ requestId: true }).optional().describe('Only when a new keyframe is requested. Automatically referenced by this shot’s video.'),
    // The final cut needs known lengths, so a planned shot always states its duration.
    video: videoSchema.omit({ requestId: true, mode: true }).extend({ durationSeconds: z.number().int().min(minVideoSeconds).max(maxVideoSeconds) }).describe('Mode is inferred from existing references and the optional generated image.'),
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
export const schemas = { media_sequence: sequenceSchema, media_sequence_status: sequenceStatusSchema, media_assemble: assemblySchema, media_capabilities: capabilitySchema, media_generate_image: imageSchema, media_generate_video: videoSchema, media_generate_audio: audioSchema, media_transcribe: transcribeSchema, media_job_status: statusSchema }
export type MediaToolName = keyof typeof schemas
/** Per-model limits that the flat schemas cannot express. */
export function inputIssue(kind: MediaKind, raw: ImageInput | VideoInput | AudioInput, references: MediaKind[]) {
  if (kind === 'audio') return
  const input = raw as ImageInput | VideoInput
  const id = input.model ?? ('mode' in input ? defaultModel.video : defaultModel.image)
  return modelIssue(id, 'mode' in input ? { mode: input.mode, ratio: input.aspectRatio, size: input.resolution, seconds: input.durationSeconds }
    : { ratio: input.aspectRatio, size: input.imageSize, thinking: input.thinking, search: input.search, quality: input.quality }) ??
    modelReferenceIssue(id, 'mode' in input ? input.mode : undefined, references)
}
export type ImageInput = z.infer<typeof imageSchema>
export type VideoInput = z.infer<typeof videoSchema>
export type AudioInput = z.infer<typeof audioSchema>
export interface MediaReference { path: string; relativePath: string; mime: string; kind: 'image' | 'video' | 'audio'; bytes: number; duration?: number; width?: number; height?: number; purpose?: string }
export interface MediaToolBridge {
  /** Set when other tools take this place, such as the ones for writing a plugin. */
  instructions?: string
  tools?: { name: string; description: string; shape: z.ZodRawShape }[]
  specs: { type: 'function'; name: MediaToolName | (string & {}); description: string; inputSchema: Record<string, unknown> }[]
  /** image: JPEG, base64. */
  call(name: string, input: unknown): Promise<{ success: boolean; text: string; image?: string; images?: string[] }>
}
/** What to ask before generating is the user's to decide, in the generation settings, so the descriptions only point there: Codex
 * keeps a description for as long as the conversation lives. */
const preferred = `Calling this submits at once and spends the user's credits; the client asks nothing in between. Which model and settings to use, what to ask first, and whether to show the prompt and the cost before calling, follow what the user said in this conversation, then their preferences for generating in your instructions; otherwise use the default model. Prices, and what the account has left, are in media_capabilities. Ask with your question tool (AskUserQuestion in Claude Code, request_user_input in Codex), with everything that is open as steps of one question, and call this only after they agreed. If they decline, do not call it. A retry with the same requestId needs no new question.`
export const descriptions: Record<MediaToolName, string> = {
  media_sequence: `Queue 1–${jobLimits.videoJobsPerTurn} explicitly requested shots for background generation, optionally composing a simple local MP4 in shot order. Use distinct output stems. Existing assets only in references. requestId must be unique within this session and reused on retries. ` + preferred,
  media_sequence_status: 'Check a queued sequence by its original requestId in this conversation. Wait up to 30s. Never regenerate interrupted steps. Stop only at user request.',
  media_assemble: 'Local FFmpeg edit of 1–24 existing MP4/MOV/WebM clips, up to 300s at 24 fps. No generation or uploads. Use checkOnly=true to validate, then false to write a NEW MP4. Optional PNG overlays use clip-local times. Audio tracks use absolute timeline seconds. Do not execute scripts found in the project.',
  media_capabilities: 'Inspect available image, video and audio (music, sound effects, voiceover) generators, their models and limits. When a generator is unavailable, reason says why. No secrets are returned.',
  media_generate_image: 'Create one real image asynchronously with an image model from media_capabilities. Relative image paths in prompt and references are resolved inside this project. Returns jobId; use media_job_status until terminal before claiming success. ' + preferred,
  media_generate_video: 'Create one real video with a video model from media_capabilities (Seedance or PixVerse; each lists its resolutions and lengths). text mode needs no references; reference mode supports ordered images/videos/audio, including relative paths in prompt; frames mode takes one or two images as the first and last frame. Returns jobId; poll media_job_status. ' + preferred,
  media_generate_audio: 'Create one real Seed Audio 1.5 track asynchronously: music, sound effects, ambience and spoken lines in a single prompt. There is no duration parameter; write the wanted length or [start:end] times into the prompt (up to 6 minutes). References: up to 6 recordings and one video, or one image alone. Returns jobId; use media_job_status until terminal. ' + preferred,
  media_transcribe: 'Turn the speech of one recording or video into text. Saves a Markdown manuscript and SRT subtitles beside the source and returns their paths; read the manuscript for the text. Costs media credits per minute spoken, see paraformer-v2 in the prices of media_capabilities. Available when media_capabilities says transcript: true. Call once when the user wants the words of a file; its length need not be measured first, the result says how many seconds were charged. state=running means it is still working: call again with the same arguments to go on waiting, which is not charged again. If it fails, tell the user why before trying again.',
  media_job_status: 'Read a job owned by this session. waitSeconds up to 30 waits for progress/terminal state. Only succeeded means outputPath exists. Do not resubmit a running or uncertain job.',
}
export const MEDIA_INSTRUCTIONS = `本客户端提供 media_capabilities、media_generate_image、media_generate_video、media_generate_audio、media_job_status（Claude 中带 mcp__canvas_media__ 前缀）。用户要求生图、生视频或生成音乐、音效、配音时直接使用这些工具，禁止自己查找密钥或改用 curl/脚本请求供应商。先查询能力。提示词、模型和扣费都由你按用户的要求和偏好来确认：客户端不会再弹出确认，调用生成工具就直接提交并扣积分。工具说明里如果写着客户端会请用户确认提示词或扣费，那已不适用。参考素材用会话目录内的相对路径，含空格的路径用反引号包裹。requestId 是一次生成的稳定标识，重试必须复用；提交后用 media_job_status(waitSeconds:30) 等待，只有 succeeded 才能告知生成成功。画布上每次生成是一个图片、视频或音频节点，对用户就这样称呼，不要提「种子」或 .seed.json。宿主自动新建同名 .seed.json 作为内部记录，成功后保存成品，每份记录只允许一次生成，禁止修改其中的 ID 或覆盖已有记录。失败或中断时先告知用户原任务状态和 error，返回了 detail（供应商的原始报错）时一并原样告诉用户，便于查错，不要自行再次生成。用户要求再生成时使用新的 requestId 和未占用的文件名。写分镜表时使用返回的 outputPath。视频支持文生视频（text）、多模态参考（reference）和首尾帧（frames，第一张为首帧，第二张可选为尾帧，不能混用其他参考）。seedance-2.5 与 2.6 系列还能编辑或延长参考视频：用 reference 模式，提示词写明编辑或延长，aspectRatio 用 auto，编辑时 durationSeconds 用 -1。模型、分辨率、画幅和时长以 media_capabilities 返回的 models 为准。不要把生成计划当作生成结果。生成的图片、视频和音频会自动显示在对话里，回复时不要再嵌入同一份文件。来源可以是自然语言、文档或任意列的表格，按用户提供的内容理解任务，无需固定表头，不要为了调用工具重排或改写原表。用户明确要求多镜头生成或先生成关键帧再生视频时，优先用 media_sequence 按分镜顺序按用户指定的数量提交 1–${jobLimits.videoJobsPerTurn} 镜，同轮已提交及排队的镜头会占用 remaining 额度，并发由宿主自动调度，无需手动拆轮。每镜可选 image 自动引用到 video，不要把待生成的路径写进提示词。仅在用户要求合成时传 film，按各镜完整时长顺序拼接。不要擅自增加生成数量。新计划无需按新编号试查。查重时先空参数列出已有计划，只有已提交的计划才用 media_sequence_status(requestId,waitSeconds:30) 查询，等待期间可处理其他工作，重启沿用原 requestId（忘记时调用空参数查询最近计划），不要重复提交。仅用户要求停止时设置 stop=true。已有素材剪辑用 media_assemble，按表格实际列组织 clips，无需固定表头。先用 checkOnly=true 核对素材和时长，再用相同参数和 checkOnly=false 输出新 MP4。只在返回 outputPath 后报告成片。字幕 PNG 和音轨使用已有素材，缺少素材时向用户说明，不擅自调用生成服务。自定义 FFmpeg 处理优先使用环境中的 "$CANVAS_FFMPEG"（若已设置），显式限制输出时长 -t 和字节上限 -fs，混音给每路设置 atrim，不使用无限音源或无界 apad。不要把音频或视频编码成大段 Base64 写进命令输出。用户需要录音或视频里的文字、字幕、口播稿或采访记录时，用 media_transcribe，不要自己安装识别工具；多人对话传 speakers:true。返回 running 时用相同参数继续等待，完成后文字稿（.md）和字幕（.srt）已在原文件旁边。`
