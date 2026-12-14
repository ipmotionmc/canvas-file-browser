import type { MediaRect } from './mediaGeometry'

/** A restrained shared surface keeps the overview and expanded frame continuous.
 * Only the few large outer groups need a graduated fill. */
export function paintFolderSurface(ctx: CanvasRenderingContext2D, rect: MediaRect, outer: boolean,
  active = false, lifted = false, dark = false) {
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
    surface.addColorStop(0, dark ? active ? '#243b37ed' : '#272b31ed' : active ? '#edf9f5ed' : '#fbfcfdee')
    surface.addColorStop(1, dark ? active ? '#1e3431d9' : '#20252cda' : active ? '#deeeeac9' : '#eaf0f5c9')
    ctx.fillStyle = surface
  } else ctx.fillStyle = dark ? active ? '#33736852' : outer ? '#262c33cf' : '#b9c9e610' : active ? '#caeae45c' : outer ? '#f1f4f9bf' : '#65809b0f'
  ctx.fill()
  if (lifted) ctx.shadowColor = 'transparent'
  if (Math.min(w,h) >= 16) {
    ctx.lineWidth = 1
    ctx.strokeStyle = dark ? active ? '#60c8af88' : '#b6c4d432' : active ? '#23887555' : outer ? '#657c982e' : '#657c9820'
    ctx.stroke()
  }
  ctx.restore()
}
