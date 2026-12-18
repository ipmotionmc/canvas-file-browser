import { defaultBoard } from '@core/skins'
/** Each level reuses every second point of the next. The pitch depends only on
 * the world transform, so growing a folder never shifts the grid under a drag. */
export function gridLevel(zoom: number) {
  const level = Math.log2(zoom)
  const fraction = level - Math.floor(level)
  const pitch = 28 * Math.pow(2, fraction)
  const t = Math.max(0, Math.min(1, (pitch - 35) / 20))
  return { pitch, fade: t * t * (3 - 2 * t) }
}

export function paintDotGrid(ctx: CanvasRenderingContext2D, width: number, height: number, x: number, y: number, zoom: number, relativeZoom: number, colors = defaultBoard) {
  const { pitch, fade } = gridLevel(zoom)
  const startX = ((x % pitch) + pitch) % pitch - pitch
  const startY = ((y % pitch) + pitch) % pitch - pitch
  const strength = Math.min(.88, Math.max(.18, relativeZoom * .6))
  ctx.fillStyle = colors.dot
  ctx.globalAlpha = strength
  const dots = (dx: number, dy: number) => {
    for (let i = startX + dx; i < width; i += pitch) {
      for (let j = startY + dy; j < height; j += pitch) ctx.fillRect(i, j, 1, 1)
    }
  }
  dots(0, 0)
  if (fade > 0) {
    ctx.globalAlpha = fade * strength
    dots(pitch / 2, 0)
    dots(0, pitch / 2)
    dots(pitch / 2, pitch / 2)
  }
  ctx.globalAlpha = 1
}
