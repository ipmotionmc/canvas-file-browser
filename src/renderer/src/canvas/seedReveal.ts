import type { SeedCard } from '@core/seed'
import { detailOpacity } from './folderOverview'
import { seedBounds, type MediaRect } from './mediaGeometry'

export interface SeedReveal {
  card: SeedCard
  expires: number
  start?: number
  frame?: number
  progress?: number
}

// Keep only the recipe, never a bitmap. The four seconds limit waiting for a
// poster, not the fade itself if the first frame arrived just before timeout.
export function beginSeedReveal(card: SeedCard, time: number, manual = false): SeedReveal {
  return {
    card: { ...card, state: manual ? 'linked' : 'succeeded', phase: manual ? '已关联' : '已完成' },
    expires: time + 4000,
  }
}

export function advanceSeedReveal(state: SeedReveal, time: number, frame: number, ready: boolean, reduced: boolean) {
  if (state.frame !== undefined && frame > state.frame + 1) return 1
  state.frame = frame
  if (state.start === undefined) {
    if (time >= state.expires) return 1
    if (!ready) return 0
    state.start = time
  }
  if (!ready || reduced) return 1
  state.progress = detailOpacity(time - state.start, 0, 260)
  return state.progress
}

// Recompute from the current viewport so a pinch cannot strand the selection
// at the screen coordinates where the poster first arrived.
export function revealBounds(frame: MediaRect, state: SeedReveal, image: MediaRect) {
  const from = seedBounds(frame, state.card)
  const p = state.progress ?? 0
  if (p === 0) return from
  const w = from.w + (image.w - from.w) * p
  const h = from.h + (image.h - from.h) * p
  return { x: frame.x + (frame.w - w) / 2, y: frame.y + frame.h - h, w, h }
}

// The seed and the result share one silhouette. Centre-crop during the
// transition only, so a different output ratio never stretches the image.
export function paintRevealingFrame(ctx: CanvasRenderingContext2D, src: CanvasImageSource,
  iw: number, ih: number, { x, y, w, h }: MediaRect) {
  const scale = Math.max(w / iw, h / ih)
  const sw = w / scale, sh = h / scale
  ctx.drawImage(src, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h)
}

export function paintResultStatus(ctx: CanvasRenderingContext2D, rect: MediaRect, readyAt: number | undefined,
  time: number, reduced: boolean, manual = false) {
  const age = readyAt === undefined ? 0 : time - readyAt
  const opacity = reduced ? Number(age < 1000) : 1 - detailOpacity(age, 920, 1260)
  if (opacity <= 0) return false
  const { x, y, w, h } = rect
  if (w < 70 || h < 46) return true
  const pad = Math.min(12, Math.max(5, w * .05))
  ctx.save()
  ctx.globalAlpha *= opacity
  ctx.translate(x + pad, y + pad)
  ctx.font = '500 11px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const status = manual ? '已关联' : '已完成'
  const text = readyAt !== undefined ? status : w >= 162 ? status + ' · 预览加载中' : '载入预览'
  const label = ctx.measureText(text).width + 27 <= w - pad * 2 ? text : ''
  ctx.fillStyle = '#effcf7f5'
  ctx.beginPath()
  ctx.roundRect(0, 0, label ? ctx.measureText(label).width + 27 : 20, 20, 6)
  ctx.fill()
  ctx.strokeStyle = ctx.fillStyle = '#096d59'
  ctx.lineWidth = 1.65
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(6, 10); ctx.lineTo(9, 13); ctx.lineTo(14, 7)
  ctx.stroke()
  if (label) ctx.fillText(label, 20, 10.5)
  ctx.restore()
  return true
}
