import type { FileType } from '@core/types'
import type { MediaRect } from './mediaGeometry'
import { paintOverviewTile } from './overviewTiles'

export interface OverviewStack<T> {
  members: T[]
  bounds: MediaRect
  size: number
}

type Item<T> = { item: T; frame: MediaRect }
const span = (r: MediaRect) => Math.max(r.w, r.h)
const median = (sizes: number[]) => sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)]

/** Partition a single directory in its own coordinates. Neither the viewport
 * nor thumbnail arrival can change membership during a pan or pinch. */
export function planStacks<T>(items: Item<T>[]): OverviewStack<T>[] {
  if (items.length < 12) return []
  const unit = median(items.map(({ frame }) => span(frame)))
  if (!(unit > 0)) return []
  const small = items.filter(({ frame }) => span(frame) <= unit * 1.7)
  const x0 = Math.min(...small.map(({ frame }) => frame.x))
  const y0 = Math.min(...small.map(({ frame }) => frame.y))
  const width = Math.max(...small.map(({ frame }) => frame.x + frame.w)) - x0
  const height = Math.max(...small.map(({ frame }) => frame.y + frame.h)) - y0
  const cols = Math.max(1, Math.round(width / (6.4 * unit)))
  const rows = Math.max(1, Math.round(height / (5.3 * unit)))
  const buckets = new Map<number, Item<T>[]>()
  for (const pair of small) {
    const { x, y, w, h } = pair.frame
    const col = Math.floor((x + w / 2 - x0) / width * cols)
    const row = Math.floor((y + h / 2 - y0) / height * rows)
    const key = row * cols + col
    const group = buckets.get(key) ?? []
    group.push(pair)
    buckets.set(key, group)
  }

  const stacks: OverviewStack<T>[] = []
  for (const group of buckets.values()) {
    if (group.length < 4) continue
    const x = Math.min(...group.map(({ frame }) => frame.x))
    const y = Math.min(...group.map(({ frame }) => frame.y))
    const w = Math.max(...group.map(({ frame }) => frame.x + frame.w)) - x
    const h = Math.max(...group.map(({ frame }) => frame.y + frame.h)) - y
    const size = median(group.map(({ frame }) => span(frame)))
    // Preserve whitespace in sparse, hand-placed arrangements.
    if (w * h > group.length * size * size * 4 || Math.min(w, h) < size * 1.2) continue
    stacks.push({ members: group.map(p => p.item), bounds: { x, y, w, h }, size })
  }
  return stacks
}

/** A stopped pinch must settle on a single layer, even between the thresholds. */
export class StackTransition {
  private collapsed?: boolean
  private opacity = 0
  private last = 0

  update(pixels: number, revealAt: number, time: number, immediate = false) {
    const initial = this.collapsed === undefined
    if (initial || pixels >= revealAt) this.collapsed = pixels < revealAt
    else if (pixels <= revealAt * .82) this.collapsed = true
    const step = initial || immediate ? 1 : Math.max(0, time - this.last) / 130
    this.last = time
    this.opacity = Math.min(1, Math.max(0, this.opacity + (this.collapsed ? step : -step)))
    return this.opacity
  }
}

export function stackViewport(width: number, height: number) {
  const side = Math.max(12, Math.min(40, width * .04))
  const top = Math.min(56, height * .12)
  return { x: side, y: top, w: Math.max(1, width - side * 2), h: Math.max(1, height - top - 80) }
}

export function revealThreshold(stack: OverviewStack<unknown>, area: MediaRect) {
  const fit = Math.min(area.w / stack.bounds.w, area.h / stack.bounds.h)
  return Math.max(30, Math.min(78, .96 * fit * stack.size))
}

export function stackCover(bounds: MediaRect): MediaRect {
  const w = Math.min(224, bounds.w * .82, bounds.h * 1.15)
  const h = w * .64
  return { x: bounds.x + (bounds.w - w) / 2, y: bounds.y + (bounds.h - h) / 2 + Math.min(w * .035, 6), w, h }
}

export function paintStack(
  ctx: CanvasRenderingContext2D, rect: MediaRect, count: number, type: FileType,
  image: ImageBitmap | HTMLImageElement | null, hover: boolean, font: string
) {
  const { x, y, w, h } = rect
  const radius = Math.min(12, w * .075)
  const path = (left: number, top: number, width: number, height: number, r: number) => {
    ctx.beginPath()
    ctx.roundRect(left, top, width, height, r)
  }
  ctx.save()
  for (const layer of [2, 1]) {
    const inset = layer * w * .05
    path(x + inset, y - layer * Math.min(7, h * .065), w - 2 * inset, h * .6, radius)
    ctx.fillStyle = layer === 2 ? '#d2dae5' : '#e4eaf1'
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1
    ctx.stroke()
  }

  path(x, y, w, h, radius)
  ctx.fillStyle = '#fff'
  ctx.shadowColor = hover ? '#25436338' : '#25436320'
  ctx.shadowBlur = hover ? 15 : 9
  ctx.shadowOffsetY = 4
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = hover ? '#3975dc' : '#fff'
  ctx.lineWidth = hover ? 3 : 2
  ctx.stroke()
  ctx.clip()
  if (image && image.width && image.height) {
    const k = Math.max(w / image.width, h / image.height)
    const iw = image.width * k, ih = image.height * k
    ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
  } else paintOverviewTile(ctx, type, rect)

  if (w > 38) {
    const label = hover && w >= 122 ? count + ' 项 · 展开' : String(count)
    const compact = w < 76
    const inset = compact ? 3 : 7
    const height = compact ? 15 : 21
    ctx.font = '500 ' + (compact ? 10 : 11) + 'px ' + font
    const width = ctx.measureText(label).width + (compact ? 10 : 28)
    const left = x + w - inset - width, top = y + h - inset - height
    path(left, top, width, height, height / 2)
    ctx.fillStyle = '#142235bc'
    ctx.fill()
    if (!compact) {
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.1
      path(left + 8, top + 6, 9, 6, 1.5)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(left + 9.5, top + 14.5)
      ctx.lineTo(left + 15.5, top + 14.5)
      ctx.stroke()
    }
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, left + (compact ? 5 : 21), top + height / 2 + .5)
  }
  ctx.restore()
}
