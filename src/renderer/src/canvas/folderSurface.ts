import { defaultBoard } from '@core/skins'
import type { MediaRect } from './mediaGeometry'

/** A restrained shared surface keeps the overview and expanded frame continuous.
 * Only the few large outer groups need a graduated fill. */
export function paintFolderSurface(ctx: CanvasRenderingContext2D, rect: MediaRect, outer: boolean,
  active = false, lifted = false, colors = defaultBoard) {
  const { x, y, w, h } = rect
  const radius = Math.min(outer ? 15 : 10, w * .066, h * .09)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  if (lifted) {
    ctx.shadowOffsetY = 6
    ctx.shadowBlur = 18
    ctx.shadowColor = '#25424e24'
  }
  if (outer && w > 170 && h > 95) {
    // At deep zoom let the world grid come through the open directory.
    ctx.globalAlpha *= Math.min(1, Math.max(.26, 1.5 - Math.min(w, h) / 1400))
    const surface = ctx.createLinearGradient(0, y, 0, y + h)
    surface.addColorStop(0, (active ? colors.active : colors.folder) + 'ed')
    surface.addColorStop(1, (active ? colors.active : colors.folderEnd) + 'd9')
    ctx.fillStyle = surface
  } else ctx.fillStyle = active ? colors.active + 'd0' : outer ? colors.folder + 'cf' : colors.title + '0e'
  ctx.fill()
  if (lifted) ctx.shadowColor = 'transparent'
  if (Math.min(w,h) >= 16) {
    ctx.lineWidth = 1
    ctx.strokeStyle = active ? colors.focus + '88' : colors.title + (outer ? '29' : '1c')
    ctx.stroke()
  }
  ctx.restore()
}
