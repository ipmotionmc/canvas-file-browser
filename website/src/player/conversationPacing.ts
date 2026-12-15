import { mediaReceipt, redundantMediaTool } from '../../../src/core/media'
import {
  presentationAt,
  presentationDuration,
  type Operation,
  type TimeSegment,
} from '../../../src/core/operations'
import { buildTypingTracks } from './typewriter'

type ToolRun = { start: number; end?: number; title: string }

/** Match actual transitions. A receipt or a poll is already represented by its media card. */
function toolRuns(operations: Operation[]) {
  const runs = new Map<string, ToolRun>()
  for (const op of operations) {
    if (op.type !== 'tool.updated') continue
    const { id, title, status, detail } = op.data.tool
    const run = runs.get(id)
    if (run) {
      if (status !== 'running') run.end ??= op.at
    } else if (
      status === 'running' &&
      !redundantMediaTool(title, status) &&
      !mediaReceipt({ id, role: 'tool', text: detail })
    ) {
      runs.set(id, { start: op.at, title })
    }
  }
  return [...runs.values()]
}

/** Keep a real running snapshot on screen before the result replaces it.
 * Work backwards so nested calls share time. Never delay an already readable
 * step, infer a start from a result, or change a source timestamp. */
function paceTools(segments: TimeSegment[], runs: ToolRun[]) {
  for (let i = runs.length - 1; i >= 0; i--) {
    const { start, end, title } = runs[i]
    if (end === undefined || end <= start) continue
    const before = runs[i - 1]?.start ?? -Infinity
    const after = runs[i + 1]?.start ?? Infinity
    const burst = Math.min(after - start, start - before) < 450
    const visible = presentationAt(segments, end) - presentationAt(segments, start)
    const extra = (burst ? 360 : 760) - visible
    if (extra <= 0.01) continue
    // Freeze before any output, references or file writes from this call.
    const anchor = start || Math.min(end / 2, 0.000001)
    segments = insertHold(segments, anchor, extra, '工具执行 · ' + title.slice(0, 60))
  }
  return segments
}

/** Add reading time at the observed message. A subsequent tool is also a
 * boundary: while text is typing, later transcript rows are still hidden. */
export function withConversationPacing(operations: Operation[], input: TimeSegment[]): TimeSegment[] {
  const runs = toolRuns(operations)
  let segments = paceTools(
    input.map((segment) => ({ ...segment })),
    runs
  )
  const textEnds = new Map<string, number>()
  const starts = runs.map((run) => run.start)
  for (const op of operations) {
    if (op.type === 'message.created') {
      starts.push(op.at)
      if (op.data.text) textEnds.set(op.data.id, op.at)
    } else if (op.type === 'message.text.appended' || op.type === 'message.text.replaced')
      textEnds.set(op.data.id, op.at)
  }
  starts.sort((a, b) => a - b)
  const groups = new Map<number, string[]>()
  for (const [id, at] of textEnds) groups.set(at, [...(groups.get(at) ?? []), id])
  const sourceEnd = segments.at(-1)!.to
  for (const [at, ids] of [...groups].sort((a, b) => a[0] - b[0])) {
    const tracks = buildTypingTracks(operations, segments)
    const finish = Math.max(
      ...ids.flatMap((id) => (tracks.get(id) ?? []).map((version) => version.times.at(-1) ?? version.at))
    )
    const next = starts.find((start) => start > at)
    const available = next === undefined ? presentationDuration(segments) : presentationAt(segments, next)
    const extra = finish + (next === undefined ? 0 : 180) - available
    if (extra <= 0.01) continue
    // A tiny positive anchor lets a message observed at source zero appear
    // before its hold; presentationAt(0) otherwise points beyond leading holds.
    const anchor = at === 0 ? Math.min(sourceEnd, (next ?? sourceEnd) / 2, 0.000001) : at
    segments = insertHold(segments, anchor, extra, '对话逐字展示')
  }
  return segments
}

function insertHold(segments: TimeSegment[], at: number, duration: number, label: string): TimeSegment[] {
  const index = segments.findIndex(
    (segment) => segment.to > segment.from && segment.from <= at && segment.to >= at
  )
  if (index < 0) return segments
  const segment = segments[index],
    pieces: TimeSegment[] = []
  // OP v1 allows at most 500 segments. Preserve the source interval when full.
  const added = at > segment.from && at < segment.to ? 2 : 1
  if (segments.length + added > 500) return segments
  const ids = new Set(segments.map((segment) => segment.id))
  let count = 1
  const id = () => {
    while (ids.has('chat-reading-' + count)) count++
    const next = 'chat-reading-' + count++
    ids.add(next)
    return next
  }
  const portion = (at - segment.from) / (segment.to - segment.from)
  if (at > segment.from) pieces.push({ ...segment, to: at, duration: segment.duration * portion })
  pieces.push({ id: id(), from: at, to: at, duration, kind: 'hold', label })
  if (at < segment.to)
    pieces.push({
      ...segment,
      id: pieces.length > 1 ? id() : segment.id,
      from: at,
      duration: segment.duration * (1 - portion),
    })
  return [...segments.slice(0, index), ...pieces, ...segments.slice(index + 1)]
}
