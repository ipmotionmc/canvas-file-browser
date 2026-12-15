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

// A single segment in OP v1 is limited to an hour. Keep the unedited clock
// available for long sessions, independent of the editable presentation.
export function originalTiming(duration: number): TimeSegment[] {
  const result: TimeSegment[] = []
  for (let from = 0; from < duration; from += 3600000) {
    const to = Math.min(from + 3600000, duration)
    result.push({ id: 'original-' + from, label: '录制原速', from, to, duration: to - from, kind: 'action' })
  }
  return result.length
    ? result
    : [{ id: 'still', from: 0, to: 0, duration: 1, label: '静止画面', kind: 'hold' }]
}

/** Read the final paced clock, including any extra typing and tool holds.
 * Several holds may share a source timestamp but have distinct playheads. */
export function previewWindows(segments: TimeSegment[]) {
  let elapsed = 0
  return segments.flatMap((s) => {
    const start = elapsed
    elapsed += s.duration
    return s.previewVersionId
      ? [
          {
            id: s.id,
            label: s.label,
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
  return (edited.length ? edited : chapters).map((op) => ({
    id: op.id,
    title: op.data.title,
    time: presentationAt(segments, op.at),
  }))
}
