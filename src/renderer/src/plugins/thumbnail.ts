import type { Entry } from '@core/types'
import type { MediaRect } from '../canvas/mediaGeometry'

import type { Artwork } from '@core/plugins'

type Provider = (path: string, digest: string) => Promise<Artwork | null>
let provider: Provider | undefined
export function connectPreviews(load: Provider) {
  provider = load
  return () => { provider = undefined; invalidatePreviews() }
}

type Preview = Artwork & { bitmap?: HTMLCanvasElement }
type Job = { entry: Entry; notify: Set<() => void> }
const cache = new Map<string, Preview | null>()
const pending = new Map<string, Job>()
const queue = new Set<string>()
let running = 0

function drain() {
  while (provider && running < 4 && queue.size) {
    const key = queue.values().next().value!
    queue.delete(key)
    const job = pending.get(key)
    if (!job) continue
    running++
    const { entry } = job
    void provider(entry.path, entry.plugin!.digest).then(value => {
      if (!value) return null
      const result: Preview = { ...value }
      if (value.pixels) {
        const canvas = document.createElement('canvas')
        canvas.width = 256
        canvas.height = 160
        canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(value.pixels), 256, 160), 0, 0)
        result.bitmap = canvas
        delete result.pixels
      }
      return result
    }).catch(() => null).then(result => {
      running--
      if (pending.get(key) === job) {
        pending.delete(key)
        if (cache.size >= 128) cache.delete(cache.keys().next().value!)
        cache.set(key, result)
        job.notify.forEach(fn => fn())
      }
      drain()
    })
  }
}

export function invalidatePreviews() {
  cache.clear()
  pending.clear()
  queue.clear()
}

function preview(entry: Entry, repaint: () => void) {
  if (!provider) return
  const key = JSON.stringify([entry.plugin!.digest, entry.path, entry.id, entry.size, entry.mtime, entry.plugin?.stamp])
  if (cache.has(key)) {
    const hit = cache.get(key)
    cache.delete(key)
    cache.set(key, hit ?? null)
    return hit
  }
  const job = pending.get(key)
  if (job) job.notify.add(repaint)
  else if (queue.size < 128) {
    pending.set(key, { entry, notify: new Set([repaint]) })
    queue.add(key)
    drain()
  }
}

// Icon artwork uses the center square of the standard preview buffer. Only
// the canvas needs a caption. Other views already display the filename.
export function iconFrame({ x, y, w, h }: MediaRect) {
  const side = Math.min(w, h)
  return { x: x + (w - side) / 2, y: y + (h - side) / 2, w: side, h: side }
}

function paintIcon(ctx: CanvasRenderingContext2D, frame: MediaRect, entry: Entry, repaint: () => void) {
  const card = entry.plugin!.thumbnail
  const { x, y, w: size } = iconFrame(frame)
  const art = card.provider && size >= 16 ? preview(entry, repaint) : undefined
  if (art?.bitmap) {
    ctx.drawImage(art.bitmap, 48, 0, 160, 160, x, y, size, size)
    return
  }
  ctx.save()
  ctx.fillStyle = art?.color ?? card.color
  ctx.beginPath()
  ctx.roundRect(x, y, size, size, size * .22)
  ctx.fill()
  if (size >= 16) {
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold ' + size * .26 + 'px system-ui'
    ctx.fillText(card.label, x + size / 2, y + size / 2, size * .84)
  }
  ctx.restore()
}

// The host paints a static placeholder immediately. Grid and canvas share
// fixed-size results and request script providers only for visible cards.
export function paintPlugin(ctx: CanvasRenderingContext2D, entry: Entry, { x, y, w, h }: MediaRect, repaint: () => void) {
  const card = entry.plugin?.thumbnail
  if (!card || w <= 0 || h <= 0) return
  if (card.layout === 'icon') return paintIcon(ctx, { x, y, w, h }, entry, repaint)
  const art = card.provider && w >= 58 && h >= 42 ? preview(entry, repaint) : undefined
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, Math.min(12, w / 14, h / 14))
  ctx.clip()
  ctx.fillStyle = art?.color ?? card.color
  ctx.fillRect(0, 0, w, h)
  if (art?.bitmap) ctx.drawImage(art.bitmap, 0, 0, w, h)
  else if (w >= 18 && h >= 15) {
    ctx.fillStyle = '#00000035'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffffffc0'
    const row = (left: number, top: number, width: number, height: number) =>
      ctx.fillRect(w * left, h * top, w * width, h * height)
    if (art?.lines?.length || art?.bars?.length) {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = Math.min(14, h * .092, w * .06) + 'px system-ui'
      const bars = art.bars ?? []
      art.lines?.slice(0, bars.length ? 1 : 4).forEach((line, i) =>
        ctx.fillText(line, w * .08, h * (.315 + .105 * i), w * .84))
      const sum = bars.reduce((n, v) => n + v, 0) || 1
      let x = .08
      bars.forEach((v, i) => {
        ctx.fillStyle = i % 2 ? '#e6dcff' : '#ffcf77'
        const width = .84 * v / sum
        row(x, .46, width * .94, .14)
        x += width
      })
    } else if (card.layout === 'timeline') {
      row(.08, .36, .26, .1)
      row(.36, .36, .42, .1)
      row(.24, .5, .35, .1)
      row(.61, .5, .31, .1)
      ctx.fillStyle = '#ffcf77'
      row(.52, .29, .012, .39)
    } else if (card.layout === 'table') {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) row(.08 + j * .215, .32 + .11 * i, .19, .08)
    } else {
      row(.08, .33, .64, .045)
      row(.08, .44, .83, .045)
      row(.08, .55, .48, .045)
    }
    if (w >= 58 && h >= 42) {
      const size = Math.min(16, h * .12, w * .085)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = '600 ' + size + 'px system-ui'
      ctx.fillStyle = '#fff'
      ctx.fillText(card.label, w * .08, h * .16, w * .84)
      ctx.fillStyle = '#00000044'
      row(0, .72, 1, .28)
      ctx.font = '500 ' + size + 'px system-ui'
      ctx.fillStyle = '#fff'
      ctx.fillText(art?.title ?? entry.plugin?.title ?? entry.name, w * .08, h * .86, w * .84)
    }
  }
  ctx.restore()
}
