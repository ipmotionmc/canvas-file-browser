import { assetRadius } from './assetSurface'
import { isPicture, type FileType } from '@core/types'
import type { MediaRect } from './mediaGeometry'

const palette: Record<FileType, [string, string]> = {
  image: ['#e5eeed', '#82a39f'],
  video: ['#f3ece3', '#b49876'],
  audio: ['#eae6f7', '#8870bd'],
  code: ['#e3ecfa', '#5980b6'],
  text: ['#e1efe6', '#47896a'],
  doc: ['#e8ecf2', '#7186a2'],
  plugin: ['#e9ebf6', '#7a80b8'],
}

/** Keep distant files distinguishable without requesting their content. */
export function paintOverviewTile(ctx: CanvasRenderingContext2D, type: FileType, box: MediaRect, dark = false) {
  const { x, y, w, h } = box
  const [paper, ink] = palette[type]
  const media = isPicture(type)
  ctx.fillStyle = dark ? '#303740' : paper
  const radius = assetRadius(w, h)
  if (media && radius <= .6 && Math.max(w, h) < 22) {
    ctx.fillRect(x, y, w, h)
    return
  }
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.fill()
  const unit = Math.min(w, h, media ? 35 : 48) / 20
  if (unit < .5 || (media && Math.max(w,h) < 44)) return
  ctx.save()
  if (media) ctx.globalAlpha *= Math.min(1, (Math.max(w, h) - 44) / 32)
  ctx.translate(x + w / 2, y + h / 2)
  ctx.scale(unit, unit)
  ctx.fillStyle = ink
  ctx.beginPath()
  if (type === 'image') {
    ctx.moveTo(-7, 4)
    ctx.lineTo(-2, -3)
    ctx.lineTo(1, .5)
    ctx.lineTo(3, -2)
    ctx.lineTo(7, 4)
    ctx.closePath()
    ctx.moveTo(5, -4)
    ctx.arc(3.5, -4, 1.5, 0, 2 * Math.PI)
  } else if (type === 'video') {
    ctx.roundRect(-7, -4.5, 10, 9, 2)
    ctx.moveTo(4, -2)
    ctx.lineTo(8, -4)
    ctx.lineTo(8, 4)
    ctx.lineTo(4, 2)
  } else if (type === 'audio') {
    for (const [i, bar] of [4, 8, 13, 6, 10, 4].entries()) ctx.roundRect(i * 2.6 - 7.3, -bar / 2, 1.6, bar, .8)
  } else {
    ctx.rect(-6, -5, 12, 2)
    ctx.rect(type === 'code' ? -3 : -6, -1, 9, 2)
    ctx.rect(-6, 3, 6, 2)
  }
  ctx.fill()
  ctx.restore()
}

export function previewBox(tile: MediaRect, sw: number, sh: number, ratio: number) {
  const maxW = Math.min(196, sw - 40)
  const maxH = Math.min(150, sh - 146)
  if (maxW < 92 || maxH < 48) return
  const imageW = Math.min(maxW, maxH * ratio)
  const imageH = imageW / ratio
  const w = Math.max(92, imageW) + 12, h = imageH + 38
  const x = Math.min(sw - w - 10, Math.max(10, tile.x + (tile.w - w) / 2))
  const above = tile.y - h - 10, below = tile.y + tile.h + 10
  if (above < 10 && below + h > sh - 68) return
  return { x, y: above >= 10 ? above : below, w, h, imageW, imageH }
}

// A distant, unopened month still reads as a collection. Keep the number of
// marks independent of the number of files and fade into the real projection.
export function paintRegionPreview(ctx: CanvasRenderingContext2D, box: MediaRect, count: number, dark: boolean) {
  const { x, y, w, h } = box
  if (w < 8 || h < 6 || !count) return
  const detail = Math.max(0, Math.min(1, (w - 36) / 22))
  const alpha = ctx.globalAlpha
  if (detail < 1) {
    ctx.globalAlpha = alpha * (1 - detail)
    ctx.fillStyle = dark ? '#8cacc342' : '#799bb946'
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, Math.min(4, h * .19))
    ctx.fill()
    ctx.globalAlpha = alpha
    if (!detail) return
  }
  ctx.globalAlpha = alpha * detail
  const columns = Math.min(5, Math.ceil(Math.sqrt(count * w / h)))
  const rows = Math.min(3, Math.ceil(count / columns))
  const dx = w * .82 / columns, dy = h * .72 / rows
  const gap = Math.min(dx, dy) * .16
  ctx.fillStyle = dark ? '#8896ac42' : '#869bb436'
  ctx.beginPath()
  for (let i = 0; i < Math.min(count, columns * rows); i++) {
    ctx.roundRect(x + .09 * w + i % columns * dx + gap / 2,
      y + .14 * h + Math.floor(i / columns) * dy + gap / 2,
      dx - gap, dy - gap, Math.min(gap, 3))
  }
  ctx.fill()
  ctx.globalAlpha = alpha
}
