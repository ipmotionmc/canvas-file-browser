import {
  canPreview,
  ReplayTimeline,
  validateSegments,
  type ReplayBundle,
  type TimeSegment,
} from '../../../src/core/operations'
import { directReplay, type DirectionPlan } from './direction'

export type Shot = {
  path: string
  label: string
  duration: number
  offset?: number
  afterSequence?: number
  document?: true
}
export interface Showcase {
  direction?: DirectionPlan
  opening?: string
  shots: Shot[]
  film: Omit<Shot, 'afterSequence' | 'offset' | 'document'>
}

/** Build a presentation without injecting viewer or chapter events into the project log.
 * Completion order may differ from storyboard order, especially for concurrent jobs. */
export function showcasePresentation(
  bundle: ReplayBundle,
  { shots, film, direction, opening = '从导演手记到分镜' }: Showcase
) {
  const { operations, sourceDuration } = bundle
  const timeline = new ReplayTimeline(bundle)
  const state = timeline.atSequence(operations.length)
  const versions = Object.values(state.versions)
  const resolve = (shot: Shot) => {
    const version = versions.findLast((v) => v.path === shot.path)
    if (
      !version ||
      version.unavailable ||
      state.nodes[version.nodeId].deleted ||
      !canPreview(bundle.resources[version.resourceId]?.mime ?? '', shot.document)
    )
      throw new Error('回放缺少可预览的素材 ' + shot.path)
    const at = shot.afterSequence === undefined ? version.at : operations[shot.afterSequence - 1]?.at
    if (at === undefined || at < version.at) throw new Error('不能在素材出现前安排特写 ' + shot.path)
    return { ...shot, version, at }
  }
  const finale = resolve(film)
  if (!bundle.resources[finale.version.resourceId].mime.startsWith('video/')) throw new Error('成片应为视频')
  const previews = shots.map(resolve).sort((a, b) => a.at - b.at)
  const segments: TimeSegment[] = []
  let cursor = 0
  const add = (
    to: number,
    duration: number,
    label: string,
    kind: TimeSegment['kind'],
    preview?: ReturnType<typeof resolve>
  ) => {
    const chapter = preview || !segments.length
    segments.push({
      id: (chapter ? 'chapter-' : 'step-') + segments.length,
      from: cursor,
      to,
      duration,
      label,
      kind,
      ...(preview && { previewVersionId: preview.version.id }),
      ...(preview?.document && { previewDocument: preview.document }),
      ...(preview?.offset !== undefined && { previewOffset: preview.offset }),
    })
    cursor = to
  }

  // Short bursts (text deltas and parallel task receipts) stay together. The
  // player's conversation clock will give typing and tool runs their own time.
  // Pace by visible changes instead of counting every shell command,
  // heartbeat and status poll as a separate pause.
  const boundaries = operations
    .filter((op) => {
      switch (op.type) {
        case 'message.created':
        case 'fs.committed':
        case 'viewer.opened':
        case 'viewer.closed':
          return true
        case 'generation.updated':
          return !!op.data.recipe || op.data.state === 'failed' || op.data.state === 'succeeded'
        default:
          return false
      }
    })
    .map((op) => op.at)
  let index = 0
  function advance(until: number) {
    while (index < boundaries.length && boundaries[index] <= until) {
      const at = boundaries[index++]
      if (at - cursor < 2800) continue
      add(
        at,
        segments.length ? Math.min(1350, 500 + Math.sqrt(at - cursor) * 3) : 2400,
        segments.length ? '压缩等待' : opening,
        'wait'
      )
    }
    if (until > cursor)
      add(until, Math.min(1200, until - cursor), segments.length ? '创作过程' : opening, 'action')
  }
  for (const shot of previews) {
    advance(shot.at)
    add(cursor, 750, '画布更新', 'hold')
    add(cursor, shot.duration, shot.label, 'hold', shot)
  }
  advance(sourceDuration)
  add(cursor, 2200, '交付成片', 'hold')
  add(cursor, finale.duration, finale.label, 'hold', finale)
  validateSegments(segments, sourceDuration)
  const featuredNodeIds = [...new Set([finale, ...previews].map((p) => p.version.nodeId))].slice(0, 12)
  return { segments: direction ? directReplay(timeline, segments, direction) : segments, featuredNodeIds }
}
