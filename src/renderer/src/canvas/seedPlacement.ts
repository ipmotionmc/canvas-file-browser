import type { SeedCard } from '@core/seed'
import { W0, PAD } from './layout'
import { seedBounds, type MediaRect } from './mediaGeometry'
import { placeNear, type Geometry } from './spatialLayout'

export interface SeedPoint {
  x: number
  y: number
  width: number
  beside?: { source: Geometry; viewport: MediaRect; gap: number }
}

/** Work in directory units. A manual click stays centered. A derivative prefers a
 * visible, empty side of the source, then the nearest free spot on the right. */
export function seedPlacement(point: SeedPoint, seed: Pick<SeedCard, 'kind' | 'aspectRatio'>, siblings: Geometry[]) {
  const { w: width, h: height } = seedBounds({ x: 0, y: 0, w: point.width, h: point.width }, seed)
  const size = { width, height, scale: width / W0 }
  if (!point.beside) return { ...placeNear(point, width, height, siblings), ...size }

  const { source, viewport, gap } = point.beside
  const padding = Math.max(PAD, gap)
  const x = source.x + (source.width - width) / 2
  const y = source.y + (source.height - height) / 2
  const sides = [
    { x: source.x + source.width + padding, y },
    { x: source.x - width - padding, y },
    { x, y: source.y + source.height + padding },
    { x, y: source.y - height - padding },
  ]
  const free = sides.filter(p => !siblings.some(s =>
    p.x < s.x + s.width + PAD && p.x + width + PAD > s.x &&
    p.y < s.y + s.height + PAD && p.y + height + PAD > s.y))
  const best = free.find(p => p.x >= viewport.x && p.y >= viewport.y &&
    p.x + width <= viewport.x + viewport.w && p.y + height <= viewport.y + viewport.h) ?? free[0]
  if (best) return { ...best, ...size }
  const near = { x: sides[0].x + width / 2, y: sides[0].y + height / 2 }
  return { ...placeNear(near, width, height, siblings), ...size }
}
