import { presentationAt, type ReplayBundle, type TimeSegment } from '@core/operations'
import type { FileAccent } from '../../../src/renderer/src/canvas/engine'

/** Content already present at the start is background, not a creative action. */
export function openingSequence(bundle: ReplayBundle) {
  const first = bundle.operations[0]
  if (first?.type !== 'fs.committed' || first.actor.id !== 'filesystem' || first.at > 350) return 0
  let end = first.sequence
  for (const op of bundle.operations.slice(1, 5)) {
    if (!op.type.startsWith('canvas.') || op.at - first.at > 150) break
    end = op.sequence
  }
  return end
}

export function fileArrivals(bundle: ReplayBundle, segments: TimeSegment[]) {
  const base = openingSequence(bundle)
  const events = bundle.operations.flatMap((op) => {
    if (op.type !== 'fs.committed' || op.sequence <= base) return []
    const files = op.data.changes.filter((c) => c.type === 'file.written')
    return files.length ? [{ time: presentationAt(segments, op.at), sequence: op.sequence, files }] : []
  })
  const empty = new Map<string, FileAccent>()
  // The presentation clock drives effects, including variable speed. A scrub
  // sets a new checkpoint: past writes never masquerade as new arrivals.
  return (time: number, sequence: number, since: number) => {
    let i = events.findLastIndex((e) => e.sequence <= sequence)
    if (i < 0 || events[i].time <= since || time - events[i].time >= 1650) return empty
    const marks = new Map<string, FileAccent>()
    for (; i >= 0 && events[i].time > since && time - events[i].time < 1650; i--) {
      const event = events[i]
      for (const [index, file] of event.files.entries()) {
        if (marks.has(file.id)) continue
        const added = !file.expectedVersionId
        const elapsed = Math.max(0, time - event.time - (added ? Math.min(index, 4) * 42 : 0))
        const enter = Math.min(1, elapsed / 330)
        marks.set(file.id, {
          kind: added ? 'added' : 'modified',
          amount: added ? (1 - enter) ** 3 : 0,
          glow: Math.min(1, elapsed / 180) * Math.min(1, Math.max(0, (1450 - elapsed) / 650)),
        })
      }
    }
    return marks
  }
}
