import type { Locale } from '@core/preferences'
import { translate } from '../preferences/translate'
import { paintSeedArt } from './seedArtwork'
import { notePreview } from './notePreview'
import { assetRadius } from './assetSurface'
import { kindLabel, seedStatusLabel, type SeedCard } from '@core/seed'
import type { MediaRect } from './mediaGeometry'

const palettes = {
  audio: ['#5c51a0', '#a493df', '#453c84'],
  invalid: ['#a34e53', '#e7ac89', '#743a4a'],
}
type Context = CanvasRenderingContext2D
type Cover = ImageBitmap | HTMLImageElement

function box(ctx: Context, x: number, y: number, w: number, h: number, r: number, color: string) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fillStyle = color
  ctx.fill()
}

function backdrop(ctx: Context, w: number, h: number, name: string, card?: SeedCard, cover?: Cover | null) {
  const kind = card ? card.kind : 'audio'
  if (cover && kind !== 'audio') {
    const scale = Math.max(w / cover.width, h / cover.height)
    const cw = w / scale, ch = h / scale
    ctx.drawImage(cover, (cover.width - cw) / 2, (cover.height - ch) / 2, cw, ch, 0, 0, w, h)
    ctx.fillStyle = '#12254116'
    ctx.fillRect(0, 0, w, h)
  } else if (card && (kind === 'video' || kind === 'image')) {
    paintSeedArt(ctx, card, name, w, h)
  } else {
    const colors = palettes[kind === 'audio' ? 'audio' : 'invalid']
    const g = ctx.createLinearGradient(0, 0, w * 0.42, h)
    g.addColorStop(0, colors[0])
    g.addColorStop(0.57, colors[1])
    g.addColorStop(1, colors[2])
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
  if (kind === 'audio') {
    // A decorative waveform, independent of playback and job progress.
    const n = Math.min(132, Math.floor(w / 4))
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      const a = Math.min(h * .29, Math.max(6, h / 2 - 30)) * (0.05 + Math.sin(t * Math.PI) * (0.15 + 0.8 * Math.abs(Math.cos(t * 9) * Math.sin(t * 73))))
      const d = (w / n) * 0.52
      ctx.roundRect(t * w - d / 2, h * 0.5 - a, d, a * 2, d / 2)
    }
    ctx.fillStyle = '#ffffffce'
    ctx.fill()
  }
}

function shadeFooter(ctx: Context, w: number, h: number, height: number) {
  const shade = ctx.createLinearGradient(0, h - height, 0, h)
  shade.addColorStop(0, '#10182e00')
  shade.addColorStop(.58, '#10182e80')
  shade.addColorStop(1, '#0e192bce')
  ctx.fillStyle = shade
  ctx.fillRect(0, h - height, w, height)
}

export function paintAudio(ctx: Context, { x, y, w, h }: MediaRect, name: string, fit: (value: string, width: number) => string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, assetRadius(w, h))
  ctx.clip()
  backdrop(ctx, w, h, name)
  shadeFooter(ctx, w, h, h * .44)
  if (w >= 100 && h >= 78) {
    ctx.font = '500 12px system-ui, sans-serif'
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(fit(name, w - 20), 10, h - 13)
  }
  ctx.restore()
}

const excerpts = new WeakMap<SeedCard, string[]>()

function summary(ctx: Context, card: SeedCard, visibleTitle: string, width: number, lines: number) {
  if (!card.promptPreview) return []
  // Some storyboard prompts start with the shot name. Strip only an explicit
  // heading separator, and only when the name is already on screen.
  let text = card.promptPreview
  if (visibleTitle && text.startsWith(visibleTitle)) {
    const rest = text.slice(visibleTitle.length)
    if (/^\s*[·：:]/u.test(rest)) text = rest.replace(/^\s*[·：:]\s*/u, '')
  }
  let source = excerpts.get(card)
  if (!source || source[0] !== text) {
    source = [text]
    excerpts.set(card, source)
  }
  return notePreview(source, width, lines, ctx)
}

function statusMark(ctx: Context, x: number, y: number, card: SeedCard, active: boolean, motion: boolean, color: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.lineWidth = 1.35
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.beginPath()
  if (active) {
    // No progress data is available. The open arc indicates activity only.
    const start = motion ? performance.now() * .0042 : -.9
    ctx.arc(0, 0, 4, start, start + Math.PI * 1.45)
    ctx.stroke()
  } else if (card.state === 'draft' && card.kind === 'image') {
    ctx.roundRect(-5, -4.5, 10, 9, 2)
    ctx.moveTo(-4.5, 2); ctx.lineTo(-1, -1); ctx.lineTo(4, 4)
    ctx.stroke()
    ctx.beginPath(); ctx.arc(2, -1.8, 1, 0, Math.PI * 2); ctx.fill()
  } else if (card.state === 'draft' && card.kind === 'video') {
    ctx.roundRect(-5, -3.5, 6.5, 7, 1.5)
    ctx.moveTo(1.5, -1); ctx.lineTo(5, -3); ctx.lineTo(5, 3); ctx.lineTo(1.5, 1)
    ctx.stroke()
  } else if (card.state === 'draft' && card.kind === 'audio') {
    for (let i = -2; i <= 2; i++) {
      const a = 5 - Math.abs(i) * 1.7
      ctx.moveTo(i * 2.3, -a); ctx.lineTo(i * 2.3, a)
    }
    ctx.stroke()
  } else {
    ctx.arc(0, 0, 2.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function paintSeed(
  ctx: Context, card: SeedCard, name: string, rect: MediaRect, cover: Cover | null,
  fit: ((text: string, width: number) => string) | null, motion: boolean, preview = false, locale: Locale = 'zh-CN'
) {
  const { x, y, w, h } = rect
  const fault = ['invalid', 'failed', 'interrupted'].includes(card.state)
  const active = ['preparing', 'submitted', 'running'].includes(card.state)
  const status = translate(locale, seedStatusLabel(card))
  const ink = fault ? '#a43638' : active ? '#087864' : '#263b48'
  const paper = fault ? '#fff1ecf5' : active ? '#ecfff9f5' : '#ffffffdf'
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, assetRadius(w, h))
  ctx.clip()
  backdrop(ctx, w, h, name, card, cover)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  // A folder texture is reused at several zoom levels. Keep its cues legible
  // without baking tiny text or a moving indicator into the cached artwork.
  if (!fit || w < 72 || h < 46) {
    if (fit && w >= 50 && h >= 26 && (fault || active)) {
      ctx.font = '500 9px system-ui, sans-serif'
      box(ctx, 3, 3, ctx.measureText(status).width + 10, 14, 5, paper)
      ctx.fillStyle = ink
      ctx.fillText(status, 8, 10)
    } else if ((active || fault) && Math.min(w, h) >= 12) {
      box(ctx, 2, 2, 7, 7, 3.5, '#ffffffda')
      box(ctx, 3.5, 3.5, 4, 4, 2, ink)
    } else if (card.state === 'draft' && Math.min(w, h) > 18) {
      const edge = Math.min(w, h)
      const scale = Math.min(1, Math.max(.65, edge / 60))
      ctx.globalAlpha *= Math.min(1, (edge - 18) / 16)
      ctx.scale(scale, scale)
      box(ctx, 3, 3, 15, 15, 5, paper)
      statusMark(ctx, 10.5, 10.5, card, false, false, ink)
    }
    ctx.restore()
    return
  }
  const pad = Math.min(14, Math.max(5, Math.round(w * .05)))
  const fs = w >= 250 ? 12 : w >= 140 ? 11 : 10
  const badge = fs + 8
  ctx.font = '500 ' + fs + 'px system-ui, sans-serif'
  const refs = card.referenceCount ?? 0
  const reference = cover ? translate(locale, w >= 150 ? '参考图' : '参考') : refs && w >= 166 ? refs + ' ' + translate(locale, '个参考') : ''
  const refW = reference ? ctx.measureText(reference).width + 12 : 0
  const showRef = !!reference && w - pad * 2 >= ctx.measureText(status).width + 26 + refW + 5
  const available = w - pad * 2 - (showRef ? refW + 5 : 0)
  const label = card.kind ? translate(locale, kindLabel[card.kind]) + ' · ' + status : status
  const compact = cover && !showRef && card.state === 'draft' ? translate(locale, '参考') : status
  const text = w >= 180 && ctx.measureText(label).width + 26 <= available ? label : compact
  const width = Math.min(available, ctx.measureText(text).width + 26)
  box(ctx, pad, pad, width, badge, 6, paper)
  const mid = pad + badge / 2
  statusMark(ctx, pad + 10, mid, card, active, motion, ink)
  ctx.fillStyle = ink
  ctx.fillText(fit(text, width - 23), pad + 19, mid + .5)
  if (showRef) {
    box(ctx, w - pad - refW, pad, refW, badge, 6, '#122537a8')
    ctx.fillStyle = '#fff'
    ctx.fillText(reference, w - pad - refW + 6, mid + .5)
  }
  if (w >= 92 && h >= 52) {
    const title = name.replace(/\.seed\.json$/i, '')
    const rich = w >= 196 && h >= 104
    const showName = !preview && (rich || !card.promptPreview || card.state !== 'draft')
    const contentWidth = w - 2 * pad
    const size = rich ? (w >= 300 ? 14 : 12) : fs + 1
    const step = size + 5
    ctx.font = '500 ' + size + 'px system-ui, sans-serif'
    const lines = (rich || !showName) && card.promptPreview !== title
      ? summary(ctx, card, showName || preview ? title : '', contentWidth, (preview || (rich && h >= 150)) ? 2 : 1) : []
    const showTitle = showName || (!preview && !lines.length)
    const count = lines.length + Number(showTitle)
    if (!count) {
      ctx.restore()
      return
    }
    const top = h - pad - step * (count - .5)
    shadeFooter(ctx, w, h, Math.min(h, pad + step * (count + 1.25)))
    ctx.fillStyle = '#fff'
    for (const [i, line] of lines.entries())
      ctx.fillText(line, pad, top + step * (i + Number(showTitle)))
    if (showTitle) {
      ctx.font = '600 ' + (rich ? size + 2 : size) + 'px system-ui, sans-serif'
      ctx.fillText(fit(title, contentWidth), pad, top)
    }
  }
  ctx.restore()
}

type Frame = { sx: number; sy: number; sw: number; sh: number }

export function paintReferenceBadge(ctx: Context, frame: Frame, label: string) {
  if (frame.sw < 92 || frame.sh < 54) return
  ctx.save()
  ctx.font = '500 11px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const max = Math.min(frame.sw - 32, 170)
  if (ctx.measureText(label).width > max) {
    let length = Math.min(label.length, 30)
    while (length && ctx.measureText(label.slice(0, length) + '…').width > max) length--
    label = label.slice(0, length) + '…'
  }
  box(ctx, frame.sx + 8, frame.sy + 8, ctx.measureText(label).width + 16, 21, 7, '#123937dd')
  ctx.fillStyle = 'white'
  ctx.fillText(label, frame.sx + 16, frame.sy + 19)
  ctx.restore()
}

/** One pass of the pulse, in milliseconds. */
export const linkPulse = 1250

type Side = 'left' | 'right' | 'top' | 'bottom'
/** The side of the card a link arrives at. None when the two lie over each other. */
function linkSide(from: Frame, to: Frame): Side | undefined {
  if (from.sx + from.sw < to.sx) return 'left'
  if (to.sx + to.sw < from.sx) return 'right'
  if (from.sy + from.sh < to.sy) return 'top'
  if (to.sy + to.sh < from.sy) return 'bottom'
}
/** Where each link arrives along its side, from 0 to 1, so that several can be told apart. In the order they come from, so they don't cross. */
export function linkEnds(sources: readonly Frame[], to: Frame): (number | undefined)[] {
  const ends: (number | undefined)[] = sources.map(() => undefined), sides = new Map<Side, number[]>()
  sources.forEach((from, i) => { const side = linkSide(from, to); if (side) sides.set(side, [...sides.get(side) ?? [], i]) })
  for (const [side, list] of sides) {
    if (list.length < 2) continue
    const upright = side === 'left' || side === 'right', place = (f: Frame) => upright ? f.sy + f.sh / 2 : f.sx + f.sw / 2
    list.sort((a, b) => place(sources[a]) - place(sources[b]) || a - b).forEach((i, n) => { ends[i] = (n + 1) / (list.length + 1) })
  }
  return ends
}

/** Join a reference to the card that uses it with one smooth curve between their edges.
 * `pulse` runs 0–1 while a point of light travels towards the card, and is absent at rest. */
export function paintSeedLink(ctx: Context, from: Frame, to: Frame, neighbors: readonly Frame[], color: string, pulse?: number, end?: number) {
  const side = linkSide(from, to)
  if (!side) return
  const horizontal = side === 'left' || side === 'right', right = side === 'left', down = side === 'top'
  // Offset vertical links away from the file caption.
  const ax = from.sx + from.sw * (horizontal ? (right ? 1 : 0) : 0.2)
  const ay = from.sy + from.sh * (horizontal ? 0.5 : down ? 1 : 0)
  const bx = to.sx + to.sw * (horizontal ? (right ? 0 : 1) : end ?? 0.29)
  const by = to.sy + to.sh * (horizontal ? end ?? 0.5 : down ? 0 : 1)
  const dx = horizontal ? (bx - ax) / 2 : 0
  const dy = horizontal ? 0 : (by - ay) / 2
  const curve = () => { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.bezierCurveTo(ax + dx, ay + dy, bx - dx, by - dy, bx, by) }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  // A long link passes behind intervening media. A trace of it stays, so it can be followed.
  curve()
  ctx.globalAlpha = .28
  ctx.stroke()
  // Everything in its way is left out at once. A clip for each would be paid for by the frame, and there can be hundreds.
  const left = Math.min(ax, bx) - 6, top = Math.min(ay, by) - 6
  const width = Math.abs(ax - bx) + 12, height = Math.abs(ay - by) + 12
  let hidden = false
  for (const other of neighbors) {
    if (other === from || other === to || other.sx > left + width || other.sx + other.sw < left ||
        other.sy > top + height || other.sy + other.sh < top) continue
    if (!hidden) { hidden = true; ctx.beginPath(); ctx.rect(left, top, width, height) }
    ctx.rect(other.sx, other.sy, other.sw, other.sh)
  }
  if (hidden) ctx.clip('evenodd')
  curve()
  ctx.globalAlpha = 1
  ctx.stroke()
  if (pulse !== undefined) {
    // The chord and the control polygon bracket the length closely enough to place a dash.
    const length = (Math.hypot(bx - ax, by - ay) + 2 * Math.hypot(dx, dy) + Math.hypot(bx - ax - 2 * dx, by - ay - 2 * dy)) / 2
    const head = pulse * length * 1.25
    ctx.strokeStyle = 'white'
    for (const [share, line, alpha] of [[0.24, 0.9, 0.3], [0.16, 1.4, 0.4], [0.08, 2, 0.6], [0.015, 2.4, 1]]) {
      const dash = Math.max(1, length * share)
      ctx.globalAlpha = alpha
      ctx.lineWidth = line
      ctx.setLineDash([dash, length * 3])
      ctx.lineDashOffset = dash - head
      ctx.stroke()
    }
  }
  ctx.restore()
}
