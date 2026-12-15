import { defaultBoard } from '@core/skins'
type Point = { x: number; y: number }
type Rect = { sx: number; sy: number; sw: number; sh: number }

/** Preview and commit use the same viewport-space intersection rules. */
export class Marquee<T> {
  constructor(
    readonly start: Point,
    readonly scope: T,
    readonly toggle: T | null,
    readonly additive: boolean
  ) {}
  dragged(end: Point) {
    return Math.hypot(this.start.x - end.x, this.start.y - end.y) >= 5
  }
  private bounds(end: Point) {
    return {
      x: Math.min(this.start.x, end.x),
      y: Math.min(this.start.y, end.y),
      w: Math.abs(this.start.x - end.x),
      h: Math.abs(this.start.y - end.y),
    }
  }
  collect(end: Point, hits: (Rect & { node: T })[], previous: Iterable<T>, eligible: (node: T) => boolean) {
    const result = new Set(this.additive ? previous : [])
    if (this.dragged(end)) {
      const { x, y, w, h } = this.bounds(end)
      for (const hit of hits)
        if (eligible(hit.node) && hit.sx < x + w && hit.sy < y + h && hit.sx + hit.sw > x && hit.sy + hit.sh > y)
          result.add(hit.node)
    } else if (this.toggle) {
      if (result.has(this.toggle)) result.delete(this.toggle)
      else result.add(this.toggle)
    }
    return result
  }
  draw(ctx: CanvasRenderingContext2D, end: Point, hits: (Rect & { node: T })[], selected: Set<T>, viewport: Point, colors = defaultBoard) {
    if (!this.dragged(end)) return
    const { x, y, w, h } = this.bounds(end)
    ctx.save()
    ctx.globalAlpha = 1
    ctx.fillStyle = colors.focus + '12'
    ctx.strokeStyle = colors.focus
    ctx.lineWidth = 1
    ctx.fillRect(x, y, w, h)
    ctx.strokeRect(x + 0.5, y + 0.5, w, h)
    for (const hit of hits) {
      if (!selected.has(hit.node)) continue
      ctx.beginPath()
      ctx.roundRect(hit.sx - 2, hit.sy - 2, hit.sw + 4, hit.sh + 4, 6)
      ctx.fill()
      ctx.stroke()
    }
    if (selected.size) {
      const label = selected.size + ' 项'
      ctx.font = '500 11px system-ui'
      const width = Math.ceil(ctx.measureText(label).width) + 16
      const left = Math.max(4, Math.min(viewport.x - width - 6, end.x + 12))
      const top = Math.max(4, Math.min(viewport.y - 28, end.y + 12))
      ctx.beginPath()
      ctx.roundRect(left, top, width, 23, 7)
      ctx.fillStyle = colors.focus
      ctx.fill()
      ctx.fillStyle = colors.onFocus
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, left + width / 2, top + 11.5)
    }
    ctx.restore()
  }
}
