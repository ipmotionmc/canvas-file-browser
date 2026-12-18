import type { Entry } from '@core/types'
import type { MediaRect } from '../canvas/mediaGeometry'

// Canvas and directory tiles share the same cheap, host-painted thumbnail.
// A zoom or scroll must never launch guest code.
export function paintPlugin(ctx: CanvasRenderingContext2D, entry: Entry, { x, y, w, h }: MediaRect) {
  const card = entry.plugin?.thumbnail
  if (!card || w <= 0 || h <= 0) return
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, Math.min(12, w / 14, h / 14))
  ctx.clip()
  ctx.fillStyle = card.color
  ctx.fillRect(0, 0, w, h)
  if (w >= 18 && h >= 15) {
    ctx.fillStyle = '#00000035'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffffffc0'
    const row = (left: number, top: number, width: number, height: number) =>
      ctx.fillRect(w * left, h * top, w * width, h * height)
    if (card.layout === 'timeline') {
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
      ctx.fillText(entry.plugin?.title ?? entry.name, w * .08, h * .86, w * .84)
    }
  }
  ctx.restore()
}
