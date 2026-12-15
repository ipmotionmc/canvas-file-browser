import { defaultBoard } from '@core/skins'
import type { Entry } from '@core/types'
import type { MediaRect } from './mediaGeometry'
import { placeNear, type Geometry } from './spatialLayout'

type Point = { x: number; y: number }
const inside = (p: Point, r: MediaRect) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h

/** Capture the original parent in screen space. Provisional growth must never
 * move the exit threshold away from the pointer. All distances are CSS pixels. */
export class FolderExit {
  readonly shelf: MediaRect
  readonly destination: string
  preview?: MediaRect
  private startedOnShelf: boolean
  private fixed?: Geometry[]
  private offset = { x: 0, y: 0 }

  constructor(readonly target: Entry, isRoot: boolean, private source: MediaRect,
    private folder: MediaRect, private start: Point, private width: number, private height: number,
    private neighbours: () => Geometry[]) {
    this.destination = isRoot ? '项目根目录' : target.name
    const w = Math.min(238, Math.max(1, width - 36))
    this.shelf = { x: (width - w) / 2, y: 14, w, h: 36 }
    this.startedOnShelf = inside(start, this.shelf)
  }

  get boundary() {
    return { ...this.source, x: this.source.x - this.offset.x, y: this.source.y - this.offset.y }
  }

  // Keep the original grab point. Avoid covering the old parent or its neighbours.
  position(dx: number, dy: number) {
    this.fixed ??= this.neighbours()
    const { x, y, w, h } = this.folder
    const free = placeNear({ x: x + w / 2 + dx, y: y + h / 2 + dy }, w, h, this.fixed)
    return { x: free.x - this.offset.x, y: free.y - this.offset.y, w, h }
  }

  update(x: number, y: number, panX: number, panY: number, bypass: boolean) {
    this.offset = { x: panX, y: panY }
    const frame = this.boundary
    const distance = Math.max(frame.x - x, frame.y - y, x - frame.x - frame.w, y - frame.y - frame.h)
    const onShelf = inside({ x, y }, this.shelf)
    if (!onShelf) this.startedOnShelf = false
    const shelf = !this.startedOnShelf && onShelf
    const ready = !bypass && x >= 0 && y >= 0 && x <= this.width && y <= this.height &&
      Math.hypot(x - this.start.x, y - this.start.y) >= 24 &&
      (shelf || distance >= (this.preview ? 8 : 20))
    this.preview = ready ? this.position(x - this.start.x + panX, y - this.start.y + panY) : undefined
    return ready
  }
}

export function paintFolderExit(ctx: CanvasRenderingContext2D, exit: FolderExit, font: string,
  fit: (label: string, width: number) => string, count = 1, colors = defaultBoard) {
  const { preview, shelf, boundary, destination } = exit
  ctx.save()
  ctx.globalAlpha = 1
  ctx.strokeStyle = colors.focus + '90'
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 5])
  ctx.beginPath()
  ctx.roundRect(boundary.x, boundary.y, boundary.w, boundary.h, 12)
  ctx.stroke()
  if (preview) {
    ctx.fillStyle = colors.focus + '17'
    ctx.strokeStyle = colors.focus
    ctx.beginPath()
    ctx.roundRect(preview.x, preview.y, preview.w, preview.h, 10)
    ctx.fill()
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.fillStyle = preview ? colors.active : colors.paper
  ctx.strokeStyle = preview ? colors.mark : colors.line
  ctx.lineWidth = 1
  ctx.shadowColor = '#203e5220'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 3
  ctx.beginPath()
  ctx.roundRect(shelf.x, shelf.y, shelf.w, shelf.h, 11)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.stroke()
  ctx.fillStyle = colors.focusInk
  ctx.font = '500 12px ' + font
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const message = preview ? (count > 1 ? count + ' 项 · ' : '') + '松开移至' : '拖到此处移至'
  ctx.fillText(fit('↑  ' + message + '「' + destination + '」', shelf.w - 18), shelf.x + shelf.w / 2, shelf.y + 18)
  ctx.restore()
}
