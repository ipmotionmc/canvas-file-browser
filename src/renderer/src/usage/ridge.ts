export type Point = readonly [x: number, y: number]
const n = (v: number) => String(Math.round(v * 100) / 100)

/** A smooth line through every point that never rises above or falls below its neighbours: a hill stands for
 * exactly what was used on its day. (Fritsch–Carlson) */
export function ridge(points: readonly Point[]): string {
  if (!points.length) return ''
  const steps = points.slice(1).map(([x, y], i) => ({ w: x - points[i][0], slope: (y - points[i][1]) / (x - points[i][0]) }))
  const lean = points.map((_, i) => {
    const a = steps[i - 1], b = steps[i]
    if (!a || !b) return 0
    // Flat at the top of a hill and at the bottom of a valley.
    return a.slope * b.slope <= 0 ? 0 : 3 * (a.w + b.w) / ((2 * b.w + a.w) / a.slope + (b.w + 2 * a.w) / b.slope)
  })
  return 'M' + points[0].map(n) + steps.map(({ w }, i) => {
    const [x, y] = points[i], [x2, y2] = points[i + 1]
    return `C${n(x + w / 3)},${n(y + lean[i] * w / 3)} ${n(x2 - w / 3)},${n(y2 - lean[i + 1] * w / 3)} ${n(x2)},${n(y2)}`
  }).join('')
}

/** What lies between two lines over the same days. */
export const band = (upper: readonly Point[], lower: readonly Point[]) => ridge(upper) + 'L' + ridge([...lower].reverse()).slice(1) + 'Z'

/** The lit part of a moon of which this share is lit, waning from the right. Its area is that share of the disc. */
export function moon(share: number, r = 50): string {
  const lit = Math.max(0, Math.min(1, share)), bulge = n(Math.abs(1 - 2 * lit) * r)
  return `M0,${-r}A${r},${r} 0 0 0 0,${r}A${bulge},${r} 0 0 ${lit > .5 ? 0 : 1} 0,${-r}Z`
}
