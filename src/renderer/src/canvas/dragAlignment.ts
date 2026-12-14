import type { MediaRect } from './mediaGeometry'

type Axis = 'x' | 'y'
type Target = MediaRect & { folder?: boolean }
interface Match { at: number; delta: number; edge: number; target: MediaRect }
export interface Guide { axis: Axis; position: number; from: number; to: number; spacing?: true }

export function selectionBounds(items: MediaRect[]): MediaRect {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const box of items) {
    x = Math.min(x, box.x)
    y = Math.min(y, box.y)
    right = Math.max(right, box.x + box.w)
    bottom = Math.max(bottom, box.y + box.h)
  }
  return { x, y, w: right - x, h: bottom - y }
}

const edges = [0, 1, .5]
const length = { x: 'w', y: 'h' } as const
const cross = { x: 'y', y: 'x' } as const

/** Coordinates are local to one folder. Thresholds stay in CSS pixels. */
export class DragAlignment {
  private visible?: { left: number; top: number; items: Target[] }
  private spacingLocks: Partial<Record<Axis, number>> = {}
  private locks: Partial<Record<Axis, Match>> = {}
  guides: Guide[] = []

  constructor(
    private moving: MediaRect,
    private others: Target[],
    private zoom: number,
    private viewport: MediaRect,
    private gutter?: Record<Axis, number>
  ) {}

  clear() {
    this.guides = []
    this.locks = {}
    this.spacingLocks = {}
  }

  move(dx: number, dy: number, panX: number, panY: number, bypass: boolean) {
    if (bypass) {
      this.clear()
      return { dx, dy }
    }
    this.guides = []
    const view = this.viewport
    const left = view.x + panX, top = view.y + panY
    if (this.visible?.left !== left || this.visible.top !== top) {
      const items = this.others.filter(r =>
        r.x + r.w > left && r.x < left + view.w && r.y + r.h > top && r.y < top + view.h)
      this.visible = { left, top, items }
    }
    const visible = this.visible.items
    const x = this.match('x', dx, dy, visible)
    const y = this.match('y', dy, dx, visible)
    const matches = { x, y }
    const offset = { x: x?.delta ?? dx, y: y?.delta ?? dy }
    for (const axis of ['x', 'y'] as const) {
      const raw = axis === 'x' ? dx : dy
      const match = matches[axis]
      const gap = this.equalSpacing(axis, raw, offset[cross[axis]], visible)
      this.spacingLocks[axis] = undefined
      if (!gap) continue
      // A nearby column can confirm a gap. Show both cues when they agree,
      // but never draw a dimension for a position we did not actually choose.
      if (match && Math.abs(match.delta - gap.delta) * this.zoom > .01) {
        if (match === this.locks[axis] || (!gap.held &&
          Math.abs(match.delta - raw) <= Math.abs(gap.delta - raw))) continue
        matches[axis] = undefined
      }
      this.spacingLocks[axis] = offset[axis] = gap.delta
      this.guides.push(...gap.guides)
    }
    this.locks = matches
    for (const axis of ['x', 'y'] as const) {
      const match = this.locks[axis]
      if (!match) continue
      const other = cross[axis], size = length[other]
      const start = this.moving[other] + offset[other]
      let from = start, to = start + this.moving[size]
      const reach = this.reach(other)
      for (const r of visible) {
        if (r[other] > start + this.moving[size] + reach || r[other] + r[size] < start - reach) continue
        if (Math.abs(r[axis] + match.edge * r[length[axis]] - match.at) * this.zoom > .5) continue
        from = Math.min(from, r[other])
        to = Math.max(to, r[other] + r[size])
      }
      this.guides.push({ axis, position: match.at, from, to })
    }
    return { dx: offset.x, dy: offset.y }
  }

  // Only inspect the two nearest neighbours on either side in the same
  // row/column. The selection may fill a gap or continue an existing rhythm.
  private equalSpacing(axis: Axis, delta: number, perpendicular: number, visible: Target[]) {
    if (!delta || (!this.gutter && visible.length < 2)) return
    const other = cross[axis], size = length[axis], depth = length[other]
    const start = this.moving[axis] + delta, end = start + this.moving[size]
    const near = this.moving[other] + perpendicular
    const center = near + this.moving[depth] / 2
    let before: Target | undefined, prior: Target | undefined
    let after: Target | undefined, next: Target | undefined
    const far = (r: MediaRect) => r[axis] + r[size]
    for (const r of visible) {
      if (center <= r[other] || center >= r[other] + r[depth]) continue
      if (far(r) <= start) {
        if (!before || far(r) > far(before)) { prior = before; before = r }
        else if (!prior || far(r) > far(prior)) prior = r
      } else if (r[axis] >= end) {
        if (!after || r[axis] < after[axis]) { next = after; after = r }
        else if (!next || r[axis] < next[axis]) next = r
      } else return
    }
    const guide = (from: number, to: number, a: Target, b?: Target): Guide => {
      // Keep vertical rulers near the trailing edge, away from group titles.
      const right = Math.min(near + this.moving[depth], a[other] + a[depth], b ? b[other] + b[depth] : Infinity)
      const position = axis === 'y' && this.gutter ? Math.max(center, right - 10 / this.zoom) : center
      return { axis: other, position, from, to, spacing: true }
    }
    const candidate = (shift: number, a: Guide, b?: Guide) => {
      const snapped = delta + shift
      const held = Math.abs(snapped - (this.spacingLocks[axis] ?? Infinity)) * this.zoom < .01
      const spacing = a.to - a.from
      if (spacing * this.zoom < 5 || spacing > this.reach(axis) || Math.abs(shift) * this.zoom > (held ? 7 : 4) ||
          (Math.abs(snapped) * this.zoom < 1 && Math.abs(delta) * this.zoom > 2)) return
      return { delta: snapped, held, guides: b ? [a, b] : [a] }
    }
    if (before && after) {
      const shift = (after[axis] - end - (start - far(before))) / 2
      return candidate(shift, guide(far(before), start + shift, before), guide(end + shift, after[axis], after))
    }
    if (prior && before) {
      const target = far(before) + before[axis] - far(prior)
      return candidate(target - start, guide(far(prior), before[axis], prior, before), guide(far(before), target, before))
    }
    if (after && next) {
      const target = after[axis] - (next[axis] - far(after))
      return candidate(target - end, guide(target, after[axis], after), guide(far(after), next[axis], after, next))
    }
    // The first pair establishes a rhythm. Existing rows always take precedence.
    if (this.gutter && before?.folder) {
      const target = far(before) + this.gutter[axis]
      return candidate(target - start, guide(far(before), target, before))
    }
    if (this.gutter && after?.folder) {
      const target = after[axis] - this.gutter[axis]
      return candidate(target - end, guide(target, after[axis], after))
    }
  }

  private reach(axis: Axis) {
    return Math.max(320 / this.zoom, this.viewport[length[axis]] * .55)
  }

  private match(axis: Axis, delta: number, perpendicular: number, visible: MediaRect[]) {
    const lock = this.locks[axis]
    const other = cross[axis], depth = length[other]
    const start = this.moving[other] + perpendicular, end = start + this.moving[depth]
    const distanceTo = (r: MediaRect) => Math.max(0, start - r[other] - r[depth], r[other] - end)
    const reach = this.reach(other)
    // A wider release threshold prevents flicker from small pointer movements.
    if (lock && (delta || !lock.delta) && Math.abs(lock.delta - delta) * this.zoom <= (Math.abs(lock.delta) * this.zoom < 1 ? 2 : 8)
      && distanceTo(lock.target) <= reach && visible.includes(lock.target))
      return lock
    let best: Match | undefined
    let score = Infinity
    const tolerance = delta === 0 ? 0 : 5 / this.zoom
    const size = length[axis]
    for (const target of visible) {
      const separation = distanceTo(target)
      if (separation > reach) continue
      for (const edge of edges) {
        const at = target[axis] + edge * target[size]
        const snapped = at - (this.moving[axis] + edge * this.moving[size])
        const error = Math.abs(snapped - delta)
        // Do not pull a card back to its starting row or column as it is picked up.
        if (Math.abs(snapped) * this.zoom < 1 && Math.abs(delta) * this.zoom > 2) continue
        if (error > tolerance) continue
        // Prefer the local row/column when two guides are a pixel apart.
        const cost = error * this.zoom < .01 ? 0 : error * this.zoom + 2 * separation / reach
        if (cost >= score) continue
        best = { at, delta: snapped, edge, target }
        score = cost
      }
    }
    return best
  }
}

const ink = '#cf4279'

export function paintGuides(ctx: CanvasRenderingContext2D, guides: Guide[], ox: number, oy: number, zoom: number, dpr: number) {
  if (!guides.length) return
  ctx.save()
  ctx.lineWidth = 1
  const crisp = (n: number) => Math.round((n - .5) * dpr) / dpr + .5
  for (const guide of guides) {
    const { axis, position, from, to, spacing } = guide
    const vertical = axis === 'x'
    const origin = vertical ? oy : ox
    const at = crisp((vertical ? ox : oy) + position * zoom)
    if (spacing) {
      const start = crisp(from * zoom + origin), end = crisp(to * zoom + origin)
      const equal = end - start >= 22 && guides.some(g => g !== guide && g.spacing && g.axis === axis)
      const line = (a: number, b: number, c: number, d: number) => {
        ctx.moveTo(vertical ? b : a, vertical ? a : b)
        ctx.lineTo(vertical ? d : c, vertical ? c : d)
      }
      ctx.strokeStyle = ink
      ctx.beginPath()
      for (const p of [start, end]) line(p, at - 3, p, at + 3)
      if (equal) {
        // A small pair of matching ticks also reads on top of image previews.
        const mid = (start + end) / 2
        line(start, at, mid - 5, at)
        line(mid + 5, at, end, at)
        for (const p of [mid - 1.5, mid + 1.5]) line(p - 1, at + 3, p + 1, at - 3)
      } else line(start, at, end, at)
      ctx.stroke()
      continue
    }
    const tail = Math.min(18, (to - from) * zoom * .2)
    const start = from * zoom + origin - tail, end = to * zoom + origin + tail
    if (end <= start) continue
    const line = vertical ? [at, start, at, end] as const : [start, at, end, at] as const
    const gradient = ctx.createLinearGradient(line[0], line[1], line[2], line[3])
    const fade = tail / (end - start)
    gradient.addColorStop(0, ink + '00')
    gradient.addColorStop(fade, ink + 'dc')
    gradient.addColorStop(1 - fade, ink + 'dc')
    gradient.addColorStop(1, ink + '00')
    ctx.strokeStyle = gradient
    ctx.beginPath()
    ctx.moveTo(line[0], line[1])
    ctx.lineTo(line[2], line[3])
    ctx.stroke()
  }
  ctx.restore()
}
