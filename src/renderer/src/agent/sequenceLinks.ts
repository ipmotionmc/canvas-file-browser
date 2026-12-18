import type { AgentMessage } from '@core/agent'
import type { MediaJobView, SequenceSlot } from '@core/media'
import type { Entry } from '@core/types'

export interface JobFile {
  job: MediaJobView
  label: string
  paths: string[]
  index: number
}
type Jobs = ReadonlyMap<string, MediaJobView>
export interface SequenceSelection {
  messageId: string
  index: number
  kind: 'image' | 'video' | 'film'
}

export function mediaPath(cwd: string, relative?: string) {
  if (!relative || relative.split(/[\\/]/).some((p) => !p || p === '.' || p === '..' || p.includes(':'))) return
  const separator = cwd.includes('\\') ? '\\' : '/'
  return cwd.replace(/[\\/]+$/, '') + separator + relative.split(/[\\/]/).join(separator)
}

export function material(slot: SequenceSlot, jobs: Jobs, cwd: string, kind: 'image' | 'video') {
  const item = slot.jobId && jobs.get(slot.jobId)
  const job = item && item.kind === kind ? item : undefined
  const state = job?.state ?? slot.state
  const path = job?.state === 'succeeded' ? mediaPath(cwd, job.outputPath) : undefined
  const seed = mediaPath(cwd, job?.seedPath)
  return { kind, state, path, seed, job, error: job?.error || slot.error }
}
export type Material = ReturnType<typeof material>

// Prefer a playable result, then its live seed. A completed frame is still
// useful before the video has been admitted or if the clip was removed.
export function shotPaths(video: Material, image?: Material) {
  return [
    ...new Set(
      [video.path ?? video.seed, image?.path, video.seed, image?.seed].filter((path): path is string => !!path)
    ),
  ]
}

// Full paths are scoped to the conversation. Two shots called 01.mp4 in
// different folders must never activate each other.
export function indexSequence(
  links: Map<string, SequenceSelection>,
  message: AgentMessage,
  jobs: Jobs,
  cwd: string
) {
  const step = message.assemblyStep
  const files: JobFile[] = []
  if (!step?.sequenceId || !step.board?.shots?.length) return files
  step.board.shots.forEach((shot, index) => {
    const image = shot.image && material(shot.image, jobs, cwd, 'image')
    const video = material(shot.video, jobs, cwd, 'video')
    for (const item of [image, video]) {
      if (!item?.job) continue
      const { path, seed, kind, job } = item
      const link = { messageId: message.id, index, kind }
      if (path) links.set(path, link)
      if (seed) links.set(seed, link)
      const label =
        String(index + 1).padStart(2, '0') +
        (kind === 'image' ? ' · 关键帧' : ' · 视频 · ' + shot.durationSeconds + ' 秒')
      const paths = kind === 'video' ? shotPaths(video, image) : shotPaths(item)
      files.push({ job, label, paths, index })
    }
  })
  if (message.state === 'completed' && step.file?.path)
    links.set(step.file.path, { messageId: message.id, index: -1, kind: 'film' })
  return files
}

export function selectedShot(links: ReadonlyMap<string, SequenceSelection>, file: Entry | null) {
  if (file?.kind !== 'file') return
  return links.get(file.path) ?? (file.seedSlot && links.get(file.seedSlot.path))
}
