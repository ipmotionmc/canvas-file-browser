import type { SeedCard } from '@core/seed'

// Closely related colours for a row of shots. The motif is an illustration,
// never a prediction of the generated frame or a synthetic progress value.
const palettes = [
  ['#72b2b0', '#fae6ba', '#246464'],
  ['#c69192', '#ffddad', '#924958'],
  ['#7998c4', '#dbdff1', '#3a5386'],
  ['#a69bcc', '#f6d9ce', '#645387'],
  ['#a3ba94', '#f6eac3', '#466c5e'],
  ['#7298aa', '#f1d0b0', '#365269'],
]

export function artworkKey(card: SeedCard, name: string) {
  const identity = card.seedId || card.promptPreview || name
  let hash = 2166136261
  for (let i = 0; i < identity.length; i++) hash = Math.imul(hash ^ identity.charCodeAt(i), 16777619)
  return hash >>> 0
}

type Context = CanvasRenderingContext2D

export function paintSeedArt(ctx: Context, card: SeedCard, name: string, w: number, h: number) {
  const key = artworkKey(card, name)
  const [sky, haze, ink] = palettes[key % palettes.length]
  const light = .55 + ((key >>> 8) % 31) / 100
  const horizon = .4 + ((key >>> 16) % 17) / 100
  const variant = (key >>> 5) % 3
  const gradient = ctx.createLinearGradient(0, 0, w * .15, h)
  gradient.addColorStop(0, sky)
  gradient.addColorStop(horizon, haze)
  gradient.addColorStop(1, ink)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, w, h)
  if (Math.min(w, h) < 10) return
  const radius = Math.min(w, h) * .105
  if (variant !== 1) {
    ctx.fillStyle = '#fff7dbeb'
    ctx.beginPath()
    ctx.arc(w * light, h * horizon - radius, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.save()
  if (key & 256) { ctx.translate(w, 0); ctx.scale(-1, 1) }
  for (let i = 0; i < 3; i++) {
    const y = h * (horizon + i * .107)
    ctx.fillStyle = ink + ['45', '77', 'ba'][i]
    ctx.beginPath()
    ctx.moveTo(0, y)
    if (variant === 0) {
      ctx.lineTo(w * .21, y - h * .13)
      ctx.lineTo(w * .42, y + h * .08)
      ctx.lineTo(w * (.62 + i * .08), y - h * .045)
      ctx.lineTo(w, y + h * .12)
    } else if (variant === 1) {
      ctx.bezierCurveTo(w * .31, y - h * .55, w * .59, y + h * .56, w, y - h * .27)
    } else {
      ctx.bezierCurveTo(w * .46, y - h * .21, w * .43, y + h * .28, w, y - h * (.08 + i * .12))
    }
    ctx.lineTo(w, h)
    ctx.lineTo(0, h)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}
