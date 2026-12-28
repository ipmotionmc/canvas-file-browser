import type { MediaKind } from './mediaModels'

/** Public media task state. No provider credentials, task IDs or remote URLs. */
export type MediaState = 'preparing' | 'submitted' | 'running' | 'succeeded' | 'failed' | 'interrupted'
export interface MediaJobView {
  seedPath?: string
  resumable?: boolean
  /** Absent in conversations saved before other models could be chosen. */
  model?: string
  /** Requested shape. Absent when the model chose it. */
  aspectRatio?: string
  jobId: string; kind: MediaKind; state: MediaState; phase: string
  outputPath: string; references: string[]; createdAt: number; updatedAt: number; error?: string
  /** What the provider itself said when it failed, so an agent can tell why. */
  detail?: string
}
// Sequence cards link to existing session jobs. No prompt, provider receipt or source path is copied.
export interface SequenceSlot {
  jobId?: string
  state: MediaState | 'queued' | 'waiting' | 'stopped' | 'blocked'
  error?: string
}
export interface SequenceShot {
  name: string
  durationSeconds: number
  image?: SequenceSlot
  video: SequenceSlot
}
export interface SequenceBoard {
  shots: SequenceShot[]
  film?: { phase: string; error?: string }
}
// An empty lookup before enqueueing is not a failed generation. Keep the
// original error for the tool caller and for the expandable diagnostics.
export function sequenceLookupMiss(step: Pick<import('./agent').AgentMessage, 'state' | 'title' | 'text'>) {
  if (step.state !== 'failed' || !/^(?:mcp__canvas_media__)?media_sequence_status$/.test(step.title ?? '')) return false
  try { return JSON.parse(step.text)?.error === '此会话没有该分镜计划' }
  catch { return false }
}

export function mediaReceipt(m: Pick<import('./agent').AgentMessage, 'id' | 'role' | 'text'>) {
  return m.role === 'tool' && (m.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(m.id))
    ? parseMediaJob(m.text)
    : null
}

export function parseMediaJob(text:string):MediaJobView | null {
  try {
    const value=JSON.parse(text) as Partial<MediaJobView>
    if (value?.seedPath !== undefined && (typeof value.seedPath !== 'string' || !/\.seed\.json$/i.test(value.seedPath) ||
        value.seedPath.split(/[\\/]/).some(segment => !segment || segment === '..' || segment === '.' || segment.includes(':')))) return null
    if (typeof value.jobId!=='string' || !['image','video','audio'].includes(value.kind ?? '') || !['preparing','submitted','running','succeeded','failed','interrupted'].includes(value.state ?? '') || typeof value.phase!=='string' || typeof value.outputPath!=='string' || !Array.isArray(value.references) || !value.references.every(r=>typeof r==='string') || typeof value.createdAt!=='number' || typeof value.updatedAt!=='number' || (value.error!==undefined && typeof value.error!=='string') || [value.model,value.aspectRatio].some(v=>v!==undefined && typeof v!=='string')) return null
    return value as MediaJobView
  } catch {return null}
}

/** Paths in this read model are scoped to the selected project, across all conversations. */
export interface ProjectJob {
  id: string
  kind: MediaKind
  name: string
  state: MediaState
  phase: string
  createdAt: number
  seedPath?: string
  outputPath?: string
  resume: boolean
}
export const taskLimit = 60
export const jobActive = (job: Pick<ProjectJob,'state'>) => ['preparing','running','submitted'].includes(job.state)

// The host publishes its own durable job card. Status reads and successful
// submit calls must not add a second, stale copy of that card to the chat.
export function redundantMediaTool(title?: string, state?: string) {
  const name = title?.replace(/^mcp__canvas_media__/, '')
  if (name === 'media_job_status' || name === 'media_assemble') return true
  return state !== 'failed' && (name === 'media_sequence' || name === 'media_sequence_status' || name === 'media_generate_image' || name === 'media_generate_video' || name === 'media_generate_audio')
}
