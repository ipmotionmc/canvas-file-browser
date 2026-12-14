import type { AgentFileChange, AgentMessage, AgentSession } from '@core/agent'
import { browserMessage } from '@core/browserStep'
import { jobActive, parseMediaJob, redundantMediaTool, type MediaJobView } from '@core/media'
import { fileTypeOf } from '@core/types'
import { indexSequence, mediaPath, type JobFile, type SequenceSelection } from './sequenceLinks'
export { mediaPath } from './sequenceLinks'

export type TimelineRow =
  | { kind: 'message'; id: string; message: AgentMessage; files?: ReadonlyMap<string, string> }
  | { kind: 'workspace'; id: string; message: AgentMessage; assets?: JobFile[] }
  | { kind: 'tools'; id: string; tools: AgentMessage[] }
  | { kind: 'media'; id: string; jobs: MediaJobView[] }

// Queue acknowledgements often arrive after the live board. Keep the latest
// status and preview below those replies, within the turn that created it.
function presentTurns(rows: TimelineRow[]) {
  const result: TimelineRow[] = []
  const boards: TimelineRow[] = []
  for (const row of rows) {
    if (row.kind === 'message' && row.message.role === 'user' && boards.length) {
      result.push(...boards)
      boards.length = 0
    }
    if (row.kind === 'workspace' && row.message.assemblyStep?.board?.shots.length) boards.push(row)
    else result.push(row)
  }
  return result.concat(boards)
}

function mediaJob(m: AgentMessage) {
  return m.role === 'tool' && (m.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(m.id))
    ? parseMediaJob(m.text)
    : null
}

// Preserve conversational order and the original transcript. Status polls are
// represented by the host's durable job, never by a second progress indicator.
export function timeline(messages: AgentMessage[], cwd: string, changes: AgentFileChange[] = []) {
  const rows: TimelineRow[] = []
  const jobs = new Map<string, MediaJobView>()
  const turnJobs = new Set<string>()
  const grouped = new Set<string>()
  const sequencePaths = new Set<string>()
  const currentBoards = new Set<string>()
  const shotLinks = new Map<string, SequenceSelection>()
  let hasBoards = false
  let turnBoard: AgentMessage | undefined
  // Job events can arrive before their sequence when a session is restored.
  for (const message of messages) {
    if (message.role === 'user') {
      turnBoard = undefined
      currentBoards.clear()
    }
    if (message.role !== 'tool' || !message.assemblyStep?.sequenceId || !message.assemblyStep.board?.shots?.length)
      continue
    hasBoards = true
    turnBoard = message
    currentBoards.add(message.id)
    for (const shot of message.assemblyStep.board.shots) {
      if (shot.image?.jobId) grouped.add(shot.image.jobId)
      if (shot.video.jobId) grouped.add(shot.video.jobId)
    }
  }
  for (const message of messages) {
    const { id } = message
    if (message.role === 'user') turnJobs.clear()
    if (message.role !== 'tool') {
      rows.push({ kind: 'message', id, message })
      continue
    }
    if (redundantMediaTool(message.title, message.state)) continue
    const browser = browserMessage(message, cwd)
    if (browser || message.assemblyStep) {
      rows.push({ kind: 'workspace', id, message: browser ?? message })
      continue
    }
    const job = mediaJob(message)
    const last = rows.at(-1)
    if (job) {
      const existing = jobs.get(job.jobId)
      if (existing) {
        if (existing.updatedAt <= job.updatedAt) Object.assign(existing, job)
        continue
      }
      jobs.set(job.jobId, job)
      if (grouped.has(job.jobId)) continue
      turnJobs.add(job.jobId)
      if (last?.kind === 'media') last.jobs.push(job)
      else rows.push({ kind: 'media', id, jobs: [job] })
    } else if (last?.kind === 'tools') last.tools.push(message)
    else rows.push({ kind: 'tools', id, tools: [message] })
  }
  // Resolve only after coalescing late job receipts, including actual image extensions.
  for (const row of rows) {
    if (row.kind === 'workspace' && row.message.assemblyStep?.board)
      row.assets = indexSequence(shotLinks, row.message, jobs, cwd)
  }
  const active = [...jobs.values()].filter(jobActive)
  const unfinished = [...jobs.values()].filter(
    (job) => turnJobs.has(job.jobId) && !jobActive(job) && job.state !== 'succeeded'
  )
  const sequence = messages.findLast((m) => m.assemblyStep?.sequenceId && m.state === 'running')
  const independent = active.filter((job) => !grouped.has(job.jobId))
  const failedBoard = turnBoard?.state === 'failed' && !turnBoard.assemblyStep?.stopped
  const progress = sequence
    ? sequence.text
    : active.length
      ? active.length + ' 项素材生成中 · ' + active[0].phase
      : unfinished.length
        ? unfinished.length + ' 项素材未完成'
        : failedBoard
          ? turnBoard?.text
          : undefined
  const inlineProgress =
    sequence?.assemblyStep?.board || (!independent.length && !unfinished.length && (active.length || failedBoard))
  // The CLI's directory diff can predate background renders. Accept exact
  // receipts from this turn too, never inferred filenames or unrelated jobs.
  if (turnBoard) {
    for (const [path, link] of shotLinks) if (currentBoards.has(link.messageId)) sequencePaths.add(path)
  }
  if (changes.length || sequencePaths.size) {
    const files = new Map<string, string>()
    const paths = new Set(sequencePaths)
    for (const change of changes) {
      if (change.kind === 'deleted') paths.delete(change.path)
      else paths.add(change.path)
    }
    for (const path of paths) {
      const relative = relativeName(cwd, path)
      if (mediaPath(cwd, relative) !== path) continue
      files.set(relative, path)
      files.set(path, path)
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]
      if (row.kind !== 'message') continue
      if (row.message.role === 'user') break
      if (row.message.role === 'assistant') row.files = files
    }
  }
  return {
    rows,
    displayRows: hasBoards ? presentTurns(rows) : rows,
    jobs,
    shotLinks,
    active,
    progress,
    sequence,
    turnBoard,
    sequencePaths,
    inlineProgress: !!inlineProgress,
  }
}

// Renderer sessions arrive as immutable IPC snapshots. Keep parsing off the
// composer keystroke path and only recalculate when that session changes.
const cache = new WeakMap<AgentSession, ReturnType<typeof timeline>>()
export function sessionTimeline(session: AgentSession) {
  let result = cache.get(session)
  if (!result) {
    result = timeline(session.messages, session.cwd, session.changes)
    cache.set(session, result)
  }
  return result
}

export function sidebarSession(session: AgentSession): AgentSession {
  if (!['completed', 'running', 'starting', 'stopped'].includes(session.status)) return session
  const { progress, active, sequence } = sessionTimeline(session)
  if (!progress) return session
  if (active.length || sequence) return { ...session, status: 'running', activity: progress }
  if (session.status === 'completed') return { ...session, status: 'failed', activity: progress }
  return session
}

export function relativeName(cwd: string, path: string) {
  return path.slice(cwd.replace(/[\\/]+$/, '').length + 1).replaceAll('\\', '/')
}

// A directory diff may include unrelated edits. Only a successful assembly
// step identifies a confirmed final cut. Keep the rest labeled as changes.
export function orderedChanges(session: Pick<AgentSession, 'messages' | 'changes' | 'cwd'>) {
  const last = session.messages.findLastIndex((m) => m.role === 'user')
  const films = new Set(
    session.messages
      .slice(Math.max(0, last))
      .flatMap((m) => (m.state === 'completed' && m.assemblyStep?.file ? [m.assemblyStep.file.path] : []))
  )
  function rank(file: AgentFileChange) {
    if (file.kind === 'deleted') return 9
    if (films.has(file.path)) return 0
    if (/\.(?:seed|schema)\.json$/i.test(file.name)) return 8
    const nested = relativeName(session.cwd, file.path).includes('/')
    const type = fileTypeOf(file.name)
    return (nested ? 4 : 1) + (type === 'video' ? 0 : /\.(csv|tsv|xlsx?)$/i.test(file.name) ? 1 : 2)
  }
  return [...session.changes].sort((a, b) => rank(a) - rank(b))
}
