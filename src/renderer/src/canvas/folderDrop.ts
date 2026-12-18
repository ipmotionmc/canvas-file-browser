import { defaultBoard } from '@core/skins'
import type { MediaRect } from './mediaGeometry'
import type { Geometry, SpatialNode } from './spatialLayout'
import { selectionBounds } from './dragAlignment'
import { transferOffset } from './transferPlacement'

/** Readiness belongs to one drag and one target. Only a painted frame may
 * arm a move, never the release event itself. Distances are in CSS pixels. */
export class FolderDrop<T> {
  readonly moving: Set<T>
  target?: T
  progress = 0
  private landing?: { x: number; y: number; z: number; tiles: MediaRect[] }
  private x = 0
  private y = 0
  private since = 0

  constructor(peers: T[]) { this.moving = new Set(peers) }

  clear() {
    this.landing = undefined
    this.target = undefined
    this.progress = 0
  }

  update(target: T | undefined, x: number, y: number, now: number) {
    if (!target || this.moving.has(target)) return this.clear()
    if (target !== this.target || (this.progress < 1 && Math.hypot(x - this.x, y - this.y) > 7)) {
      this.landing = undefined
      this.target = target
      this.x = x
      this.y = y
      this.since = now
    }
    this.progress = Math.min(1, (now - this.since) / 380)
  }

  ready(target?: T) {
    return !!target && target === this.target && this.progress === 1
  }

  // Do not repeat collision detection on each animation frame while stationary.
  preview(target: SpatialNode, center: { x: number; y: number }, z: number, build: () => MediaRect[]) {
    const last = this.landing
    if (last && last.x === center.x && last.y === center.y && last.z === z) return last.tiles
    const frames = build()
    const box = selectionBounds(frames)
    const { dx, dy } = transferOffset(target, box, center)
    const tiles = (frames.length <= 24 ? frames : [box]).map(r => ({ ...r, x: r.x + dx, y: r.y + dy }))
    this.landing = { ...center, z, tiles }
    return tiles
  }
}

export function projectSlot(r: Geometry, factor: number): MediaRect {
  return { x: (r.x + (r.originX ?? 0) * r.scale) * factor, y: (r.y + (r.originY ?? 0) * r.scale) * factor,
    w: r.width * factor, h: r.height * factor }
}

export function paintLanding(ctx: CanvasRenderingContext2D, tiles: MediaRect[], left: number, top: number, z: number, colors = defaultBoard) {
  ctx.fillStyle = colors.focus + '22'
  ctx.strokeStyle = colors.focus + 'aa'
  ctx.lineWidth = 1.25
  ctx.setLineDash([4, 3])
  for (const tile of tiles) {
    const w = tile.w * z, h = tile.h * z
    ctx.beginPath()
    ctx.roundRect(left + tile.x * z, top + tile.y * z, w, h, Math.min(9, w / 6, h / 6))
    ctx.fill()
    ctx.stroke()
  }
}

/** Keep the status ring and keyboard hint in the same positions as the dwell completes. */
export function paintDropHint(ctx: CanvasRenderingContext2D, mouse: { x: number; y: number },
  width: number, height: number, text: string, progress: number, font: string,
  fit: (text: string, width: number) => string, colors = defaultBoard) {
  if (width < 84) return
  ctx.save()
  ctx.globalAlpha = 1
  ctx.font = '500 12px ' + font
  const shortcut = width >= 390 ? 88 : 0
  const label = fit(text, Math.min(224, width - shortcut - 60))
  const w = Math.min(width - 16, ctx.measureText(label).width + 43 + shortcut)
  const x = Math.max(8, mouse.x + w + 24 > width ? mouse.x - w - 14 : mouse.x + 14)
  const y = Math.max(8, mouse.y + 64 > height ? mouse.y - 50 : mouse.y + 16)
  const ready = progress === 1
  ctx.shadowColor = '#203e521f'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 3
  ctx.fillStyle = colors.paper
  ctx.beginPath(); ctx.roundRect(x, y, w, 34, 11); ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = ready ? colors.mark : colors.border
  ctx.lineWidth = 1; ctx.stroke()
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(x + 17, y + 17, 5, 0, 2 * Math.PI)
  ctx.strokeStyle = colors.line; ctx.stroke()
  ctx.beginPath(); ctx.arc(x + 17, y + 17, 5, -Math.PI / 2, (2 * progress - .5) * Math.PI)
  ctx.strokeStyle = colors.focusInk; ctx.lineCap = 'round'; ctx.stroke()
  if (ready) {
    ctx.fillStyle = colors.focusInk
    ctx.beginPath(); ctx.arc(x + 17, y + 17, 2, 0, 2 * Math.PI); ctx.fill()
  }
  ctx.fillStyle = ready ? colors.focusInk : colors.text
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.fillText(label, x + 30, y + 17)
  if (shortcut) {
    ctx.fillStyle = colors.line; ctx.fillRect(x + w - shortcut, y + 10, 1, 14)
    ctx.font = '11px ' + font; ctx.fillStyle = colors.body
    ctx.fillText('Shift 仅排版', x + w - shortcut + 11, y + 17)
  }
  ctx.restore()
}
