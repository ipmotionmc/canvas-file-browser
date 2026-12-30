import type { MediaRect } from './mediaGeometry'
import { GROUP_GAP } from './layout'

export type SelectionAction = 'left' | 'top' | 'horizontal' | 'vertical'

const edge = 10
const gap = 10
const dock = 72
export const selectionPadding = 6

// Titles use the parent's fit scale. Zooming in to refine a group must not
// shrink its gutter enough to push the title back inside on zooming out.
export function folderGutter(fit: number) {
  return { x: GROUP_GAP.x, y: Math.max(GROUP_GAP.y, 40 / fit) }
}

/** Keep the toolbar in screen pixels. A mixed selection has no shared frame. */
export function groupBarPosition(frame: MediaRect | undefined, width: number, height: number,
  barWidth: number, barHeight: number, nameHeight = 0, titles: MediaRect[] = [], caption = 0) {
  const center = frame ? frame.x + frame.w / 2 : width / 2
  const inset = Math.min(edge, Math.max(0, (width - barWidth) / 2))
  const x = Math.max(inset, Math.min(center - barWidth / 2, width - barWidth - inset))
  const limit = Math.max(edge, height - dock - barHeight)
  const above = frame ? frame.y - gap - barHeight : limit
  const below = frame ? frame.y + frame.h + gap + caption : limit
  // Move past a nearby title strip, never across a distant group of files.
  let top = above, bottom = below
  if (frame) for (const title of titles) {
    if (title.x >= x + barWidth || title.x + title.w <= x) continue
    if (title.y < above + barHeight && title.y + title.h > above - 4)
      top = Math.min(top, title.y - barHeight - 4)
    if (title.y < below + barHeight + 4 && title.y + title.h > below)
      bottom = Math.max(bottom, title.y + title.h + 4)
  }
  const flip = top < edge && bottom <= limit
  const y = Math.max(edge, Math.min(limit, flip ? bottom : top < edge ? above : top))
  const nameSpace = nameHeight + 7
  const openDown = y - edge < nameSpace || (flip && limit - y >= nameSpace)
  return { x: Math.round(x), y: Math.round(y), openDown }
}

/** Prefer a clear view of the asset. Reserve its caption when the tools flip
 * below it. A prompt opens under its card, as its editor does. */
export function nodeToolsPosition(frame: MediaRect, width: number, height: number,
  w: number, h: number, mode: 'actions' | 'above' | 'summary' | 'detail', titles: MediaRect[],
  occupied?: (rect: MediaRect) => boolean) {
  const bar = groupBarPosition(frame, width, height, w, h, 0, titles, mode === 'summary' ? 0 : 22)
  // With the prompt open below, the bar never leaves the other side.
  if (mode === 'above') return { x: bar.x, y: bar.y < frame.y ? bar.y : Math.max(edge, Math.round(frame.y - gap - h)) }
  // The prompt sits under its card, where its editor opens.
  const under = Math.round(frame.y + frame.h + gap)
  if (mode === 'summary' && under >= edge && under + h <= height - dock) return { x: bar.x, y: under }
  const below = Math.round(frame.y + frame.h + gap + 22)
  if (mode === 'detail') return { x: bar.x, y: Math.max(edge, Math.min(below, height - dock - h)) }
  if (mode === 'actions' && occupied && bar.y < frame.y && below + h <= height - dock &&
      occupied({ x: bar.x, y: bar.y, w, h }) && !occupied({ x: bar.x, y: below, w, h }) &&
      !titles.some(t => t.x < bar.x + w && t.x + t.w > bar.x && t.y < below + h + 4 && t.y + t.h > below - 4))
    return { x: bar.x, y: below }
  const left = frame.x - gap - w, right = frame.x + frame.w + gap
  const fitsRight = right + w <= width - edge
  const overlaps = bar.y < frame.y + frame.h && bar.y + h > frame.y
  if (overlaps && (fitsRight || left >= edge)) {
    const y = frame.y + (frame.h - h) / 2
    return { x: Math.round(fitsRight ? right : left), y: Math.round(Math.max(edge, Math.min(y, height - dock - h))) }
  }
  return { x: bar.x, y: bar.y }
}

/** Leave room for the floating bar above the result and the navigation dock below. */
export function selectionFocusArea(width: number, height: number, barHeight: number) {
  const y = edge + barHeight + gap + selectionPadding
  return { x: 22, y, w: Math.max(1, width - 44), h: Math.max(1, height - y - dock - selectionPadding) }
}

/** Align actual image edges, leaving letterbox space and folder origins intact. */
export function selectionOffsets(boxes: MediaRect[], action: SelectionAction, minGap: number) {
  const horizontal = action === 'left' || action === 'horizontal'
  const sorted = boxes
    .map((r, i) => ({ i, start: horizontal ? r.x : r.y, size: horizontal ? r.w : r.h }))
    .sort((a, b) => a.start - b.start)
  const offsets = boxes.map(() => ({ x: 0, y: 0 }))
  if (boxes.length < 2) return offsets
  let cursor = sorted[0].start
  const span = Math.max(...sorted.map((b) => b.start + b.size)) - cursor
  const gap = Math.max(minGap, (span - sorted.reduce((sum, b) => sum + b.size, 0)) / (boxes.length - 1))
  for (const b of sorted) {
    offsets[b.i][horizontal ? 'x' : 'y'] = cursor - b.start
    if (action === 'horizontal' || action === 'vertical') cursor += b.size + gap
  }
  // Cards in the same row/column would otherwise fold onto one another.
  if (action === 'left' || action === 'top') {
    const cross = horizontal ? 'y' : 'x'
    const order = boxes
      .map((r, i) => ({ i, start: r[cross], size: horizontal ? r.h : r.w }))
      .sort((a, b) => a.start - b.start)
    let end = -Infinity
    for (const b of order) {
      const start = Math.max(b.start, end)
      offsets[b.i][cross] = start - b.start
      end = start + b.size + minGap
    }
  }
  return offsets
}
