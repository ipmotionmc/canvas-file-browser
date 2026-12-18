import { defaultBoard } from '@core/skins'
/** One silhouette for artwork, placeholders and interaction outlines. */
export const assetRadius = (w: number, h: number) => Math.max(0, Math.min(9, w * .05, h * .1))

/** Leave the rounded path active for the caller's clip. Avoid blur on the
 * numerous small cards and on giant frames far beyond the viewport. */
export function assetPaper(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  dpr: number, emphasized = false, colors = defaultBoard) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, assetRadius(w, h))
  ctx.save()
  if (w >= 100 && h >= 60 && w * h < 2_000_000) {
    ctx.shadowColor = emphasized ? '#142b4826' : '#142b4814'
    ctx.shadowBlur = (emphasized ? 10 : 5) * dpr
    ctx.shadowOffsetY = (emphasized ? 3 : 1.5) * dpr
  }
  ctx.fillStyle = colors.paper
  ctx.fill()
  ctx.restore()
}

/** Small vector marks keep a table recognizable as it crosses the text threshold. */
export function pageMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, table: boolean, colors = defaultBoard) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / 14, size / 14)
  ctx.strokeStyle = table ? colors.tableInk : colors.body
  ctx.lineWidth = 1.25
  ctx.beginPath()
  ctx.roundRect(1, 1, 12, 12, 2.2)
  if (table) {
    ctx.moveTo(1, 5); ctx.lineTo(13, 5)
    ctx.moveTo(5, 5); ctx.lineTo(5, 13)
    ctx.moveTo(1, 9); ctx.lineTo(13, 9)
  } else {
    ctx.moveTo(3.5, 5); ctx.lineTo(10.5, 5)
    ctx.moveTo(3.5, 8.5); ctx.lineTo(9, 8.5)
  }
  ctx.stroke()
  ctx.restore()
}
