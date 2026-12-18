import { browserPlayable, type Entry } from '@core/types'
import type { MediaRect } from './mediaGeometry'

export function canPlay(entry: Entry) {
  return (
    !entry.seed && (entry.fileType === 'audio' || entry.fileType === 'video') && browserPlayable(entry.name)
  )
}

type Point = { x: number; y: number }
export type PlayButton = Point & { radius: number }

export function playButton(rect: MediaRect, audio: boolean): PlayButton | null {
  const { x, y, w, h } = rect
  if (w < 40 || h < 24) return null
  const radius = Math.min(18, Math.max(8, Math.min(w, h) * 0.16))
  const pad = Math.min(10, h * 0.1)
  return { x: x + radius + pad, y: audio ? y + h / 2 : y + h - radius - pad, radius }
}

export function overPlay(button: PlayButton, point: Point) {
  return Math.hypot(point.x - button.x, point.y - button.y) <= Math.max(12, button.radius + 2)
}

export function paintPlay(ctx: CanvasRenderingContext2D, button: PlayButton, hover: boolean) {
  const { x, y, radius: r } = button
  ctx.save()
  ctx.fillStyle = hover ? '#147765' : '#142338bc'
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#ffffff80'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.moveTo(x - r * 0.25, y - r * 0.43)
  ctx.lineTo(x + r * 0.47, y)
  ctx.lineTo(x - r * 0.25, y + r * 0.43)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}
