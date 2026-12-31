import type { AgentFileChange, AgentMessage, AgentSession } from '@core/agent'
import { browserMessage } from '@core/browserStep'
import { jobActive, mediaReceipt, redundantMediaTool, type MediaJobView } from '@core/media'
import { fileTypeOf } from '@core/types'
import { indexSequence, mediaPath, type JobFile, type SequenceSelection } from './sequenceLinks'
export { mediaPath } from './sequenceLinks'

export type TimelineRow =
  | { kind: 'message'; id: string; message: AgentMessage; files?: ReadonlyMap<string, string> }
  | { kind: 'workspace'; id: string; message: AgentMessage; assets?: JobFile[] }
  | { kind: 'tools'; id: string; tools: AgentMessage[] }
  | { kind: 'media'; id: string; jobs: MediaJobView[] }
  | { kind: 'change'; id: string; message: AgentMessage }

function rowTime(row: TimelineRow) {
  if (row.kind === 'tools') return row.tools[0].at
  if (row.kind === 'media') return row.jobs[0].createdAt
  return row.message.at
}

// Queue acknowledgements often arrive after the live board. Keep a running
// board at the bottom of its turn, below those replies. A finished board stays
// below what happened while it ran but above what came after it, so later
// replies and commands never pile up above a board that is already done.
function presentTurns(rows: TimelineRow[], ended: (board: AgentMessage) => number | undefined) {
  const result: TimelineRow[] = []
  let rest: TimelineRow[] = []
  let boards: { row: TimelineRow; after: number; end?: number }[] = []
  const flush = () => {
    const placed = boards.map(({ row, after, end }) => {
      let at = rest.length
      if (end !== undefined) {
        at = after
        while (at < rest.length && rowTime(rest[at]) <= end) at++
      }
      return { row, at }
    })
    for (let i = 0; i <= rest.length; i++) {
      for (const board of placed) if (board.at === i) result.push(board.row)
      if (i < rest.length) result.push(rest[i])
    }
    rest = []
    boards = []
  }
  for (const row of rows) {
    if (row.kind === 'message' && row.message.role === 'user' && !row.message.steering) flush()
    if (row.kind === 'workspace' && row.message.assemblyStep?.board?.shots.length)
      boards.push({ row, after: rest.length, end: ended(row.message) })
    else rest.push(row)
  }
  flush()
  return result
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
    if (message.role === 'user' && !message.steering) {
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
  // Below everything the turn said and did, also while more is still added to it.
  let change: AgentMessage | undefined
  const settle = () => { if (change) rows.push({ kind: 'change', id: change.id, message: change }); change = undefined }
  for (const message of messages) {
    const { id } = message
    if (message.projectChange) { settle(); change = message; continue }
    if (message.role === 'user' && !message.steering) settle()
    if (message.role === 'user' && !message.steering) turnJobs.clear()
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
    const job = mediaReceipt(message)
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
  settle()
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
      if (row.message.role === 'user' && !row.message.steering) break
      if (row.message.role === 'assistant') row.files = files
    }
  }
  return {
    rows,
    displayRows: hasBoards ? presentTurns(rows, (board) => boardEnd(board, jobs)) : rows,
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

// When a finished board last changed: its newest job receipt, or when it was
// planned if no job ever started. A running board has no end yet.
function boardEnd(board: AgentMessage, jobs: ReadonlyMap<string, MediaJobView>) {
  if (board.state === 'running') return undefined
  let end = board.at
  for (const shot of board.assemblyStep?.board?.shots ?? []) {
    for (const id of [shot.image?.jobId, shot.video.jobId]) {
      const job = id ? jobs.get(id) : undefined
      if (job) end = Math.max(end, job.updatedAt)
    }
  }
  return end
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

/** A running step shows what it does and its own time in the conversation, so the status line need not repeat it. Thinking and plan lines say something the steps don't. */
export function runningStepShown(session: Pick<AgentSession, 'status' | 'activityKind' | 'messages'>) {
  return session.status === 'running' && !session.activityKind && session.messages.some(m => m.role === 'tool' && m.state === 'running')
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
  const last = session.messages.findLastIndex((m) => m.role === 'user' && !m.steering)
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
