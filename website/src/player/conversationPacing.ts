import { presentationAt, presentationDuration, type Operation, type TimeSegment } from '../../../src/core/operations'
import { buildTypingTracks } from './typewriter'

/** Add reading time at the observed message, rather than rushing text or
 * padding only the end. Source timestamps and operations remain immutable. */
export function withConversationPacing(operations: Operation[], input: TimeSegment[]): TimeSegment[] {
  let segments = input.map(segment => ({ ...segment }))
  const textEnds = new Map<string, number>()
  const starts: number[] = []
  for (const op of operations) {
    if (op.type === 'message.created') {
      starts.push(op.at)
      if (op.data.text) textEnds.set(op.data.id, op.at)
    } else if (op.type === 'message.text.appended' || op.type === 'message.text.replaced') textEnds.set(op.data.id, op.at)
  }
  const groups = new Map<number, string[]>()
  for (const [id, at] of textEnds) groups.set(at, [...(groups.get(at) ?? []), id])
  const sourceEnd = segments.at(-1)!.to
  for (const [at, ids] of [...groups].sort((a, b) => a[0] - b[0])) {
    const tracks = buildTypingTracks(operations, segments)
    const finish = Math.max(...ids.flatMap(id => (tracks.get(id) ?? []).map(version => version.times.at(-1) ?? version.at)))
    const next = starts.find(start => start > at)
    const available = next === undefined ? presentationDuration(segments) : presentationAt(segments, next)
    const extra = finish + (next === undefined ? 0 : 180) - available
    if (extra <= .01) continue
    // A tiny positive anchor lets a message observed at source zero appear
    // before its hold; presentationAt(0) otherwise points beyond leading holds.
    const anchor = at === 0 ? Math.min(sourceEnd, (next ?? sourceEnd) / 2, .000001) : at
    segments = insertReadingTime(segments, anchor, extra)
  }
  return segments
}

function insertReadingTime(segments: TimeSegment[], at: number, duration: number): TimeSegment[] {
  const ids = new Set(segments.map(segment => segment.id))
  let count = 1
  const id = () => { while (ids.has('chat-reading-' + count)) count++; const next = 'chat-reading-' + count++; ids.add(next); return next }
  const index = segments.findIndex(segment => segment.to > segment.from && segment.from <= at && segment.to >= at)
  if (index < 0) return segments
  const segment = segments[index], pieces: TimeSegment[] = []
  const portion = (at - segment.from) / (segment.to - segment.from)
  if (at > segment.from) pieces.push({ ...segment, to: at, duration: segment.duration * portion })
  pieces.push({ id: id(), from: at, to: at, duration, kind: 'hold', label: '对话逐字展示' })
  if (at < segment.to) pieces.push({ ...segment, id: pieces.length > 1 ? id() : segment.id, from: at, duration: segment.duration * (1 - portion) })
  return [...segments.slice(0, index), ...pieces, ...segments.slice(index + 1)]
}
