import type { TimeSegment } from './types'
import { fail, object, id, finite, string } from './validation'
const MAX_SEGMENT_MS = 3600000
// A single segment in OP v1 is limited to an hour. Keep the unedited clock
// available for long sessions, independent of the editable presentation.
export function originalTiming(duration: number): TimeSegment[] {
  const result: TimeSegment[] = []
  for (let from = 0; from < duration; from += MAX_SEGMENT_MS) {
    const to = Math.min(from + MAX_SEGMENT_MS, duration)
    result.push({ id: 'original-' + from, label: '录制原速', from, to, duration: to - from, kind: 'action' })
  }
  return result.length
    ? result
    : [{ id: 'still', from: 0, to: 0, duration: 1, label: '静止画面', kind: 'hold' }]
}

export const presentationDuration = (segments: TimeSegment[]) => segments.reduce((n, s) => n + s.duration, 0)
export function sourceAt(segments: TimeSegment[], presentationTime: number): number {
  let elapsed = 0, source = 0
  for (const s of segments) {
    if (s.duration > 0 && presentationTime < elapsed + s.duration) return s.from + Math.max(0, (presentationTime - elapsed) / s.duration) * (s.to - s.from)
    elapsed += s.duration; source = s.to
  }
  return source
}
export function presentationAt(segments: TimeSegment[], sourceTime: number): number {
  let elapsed = 0
  for (const s of segments) {
    if (sourceTime <= s.to && s.to > s.from) return elapsed + Math.max(0, (sourceTime - s.from) / (s.to - s.from)) * s.duration
    elapsed += s.duration
  }
  return elapsed
}
export function validateSegments(segments: TimeSegment[], sourceDuration: number) {
  if (!Array.isArray(segments) || !segments.length || segments.length > 500) fail('演示时间线无效')
  let end = 0; const ids = new Set<string>()
  for (const s of segments) {
    if (!object(s) || !id(s.id) || ids.has(s.id) || ![s.from, s.to, s.duration].every(finite) || s.from !== end || s.to < s.from || s.duration < 0 || s.duration > MAX_SEGMENT_MS || !string(s.label, 200) || !['action', 'wait', 'hold'].includes(s.kind)) fail('演示片段必须连续、有序且时间有效')
    if (s.from === s.to && (s.duration === 0 || s.kind !== 'hold')) fail('静止片段需要明确的阅读时长')
    if (s.kind === 'hold' && s.from !== s.to) fail('阅读停留不应推进录制时间')
    if (s.previewVersionId !== undefined && (s.kind !== 'hold' || !id(s.previewVersionId)))
      fail('作品特写只能绑定到停留片段')
    if (s.previewDocument !== undefined && (s.previewDocument !== true || !s.previewVersionId))
      fail('文档特写需要指定版本')
    if (s.previewOffset !== undefined && (!s.previewVersionId || !finite(s.previewOffset) || s.previewOffset < 0 || s.previewOffset > 3600000))
      fail('视频特写起点无效')
    ids.add(s.id); end = s.to
  }
  if (end !== sourceDuration || presentationDuration(segments) <= 0) fail('演示时间线未覆盖全部录制')
}

/** Suggest a watchable first edit; canonical source OPs remain untouched. */
export function recommendPresentation(operations: { at: number; type: string }[], sourceDuration: number): TimeSegment[] {
  const segments: TimeSegment[] = []
  let activeFrom = 0, previous = 0, previousType = ''
  const add = (from: number, to: number, duration: number, kind: TimeSegment['kind'], label: string) => { if (to > from || kind === 'hold') segments.push({ id: 'auto-' + (segments.length + 1), from, to, duration, kind, label }) }
  for (const op of [...operations, { at: sourceDuration, type: 'end' }]) {
    if (op.at - previous > 3500) {
      add(activeFrom, previous, previous - activeFrom, 'action', '创作过程')
      const reading = previousType === 'viewer.opened'
      add(previous, op.at, Math.min(op.at - previous, reading ? 6000 : 1200), reading ? 'action' : 'wait', reading ? '阅读成果' : previous === 0 ? '压缩开始前停顿' : '压缩等待')
      activeFrom = op.at
    }
    previous = op.at; previousType = op.type
  }
  add(activeFrom, sourceDuration, sourceDuration - activeFrom, 'action', '创作过程')
  add(sourceDuration, sourceDuration, 2000, 'hold', '成果停留')
  if (segments.some(s => s.duration > MAX_SEGMENT_MS)) return originalTiming(sourceDuration)
  if (segments.length > 500) return [{ id: 'auto-compact', from: 0, to: sourceDuration, duration: Math.min(sourceDuration || 1, 60000), kind: 'action', label: '精简演示' }]
  return segments
}
