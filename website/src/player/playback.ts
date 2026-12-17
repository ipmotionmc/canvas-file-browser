import { readGuidance } from './direction'
import { presentationAt, type Operation, type TimeSegment } from '@core/operations'

/** Preserve event order at shared timestamps, including sub-millisecond chapter boundaries. */
export function sequenceAt(operations: Operation[], source: number) {
  let lo = 0,
    hi = operations.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (operations[mid].at <= source + 1e-7) lo = mid + 1
    else hi = mid
  }
  return lo
}

export { originalTiming } from '@core/operations'

/** Read the final paced clock, including any extra typing and tool holds.
 * Several holds may share a source timestamp but have distinct playheads. */
export function previewWindows(segments: TimeSegment[]) {
  let elapsed = 0
  return segments.flatMap((s, index) => {
    const start = elapsed
    elapsed += s.duration
    const previous = segments[index - 1]
    const guidance = readGuidance(s)
    return s.previewVersionId
      ? [
          {
            id: s.id,
            label: s.label,
            ...(guidance && { guidance }),
            lead: previous?.kind === 'hold' && !previous.previewVersionId ? previous.duration : 0,
            start,
            end: elapsed,
            versionId: s.previewVersionId,
            ...(s.previewDocument && { document: s.previewDocument }),
            offset: s.previewOffset ?? 0,
          },
        ]
      : []
  })
}

export function markers(ops: Operation[], segments: TimeSegment[], presentation: TimeSegment[] = segments) {
  const chapters = ops.filter((op) => op.type === 'chapter.marked')
  // Editor chapters are presentation annotations. Native OPs are never renumbered.
  if (!chapters.length) {
    const starts = new Map(previewWindows(segments).map((w) => [w.id, w.start]))
    return presentation
      .filter((s) => s.id.startsWith('chapter-'))
      .map((s) => ({ id: s.id, title: s.label, time: starts.get(s.id) ?? presentationAt(segments, s.from) }))
  }
  const edited = chapters.filter((op) =>
    presentation.some((s) => s.from === op.at && s.label === op.data.title)
  )
  const recorded = (edited.length ? edited : chapters).map((op) => ({
    id: op.id,
    title: op.data.title,
    time: presentationAt(segments, op.at),
  }))
  const guides = previewWindows(segments)
    .filter((shot) => shot.guidance && !recorded.some((item) => item.id === shot.id))
    .map((shot) => ({ id: shot.id, title: shot.label, time: shot.start }))
  return guides.length ? [...recorded, ...guides].sort((a, b) => a.time - b.time) : recorded
}
