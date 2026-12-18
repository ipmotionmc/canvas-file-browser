import { HEAD, H0, PAD, PORTRAIT_RATIO, W0, type Cell, type Layout } from './layout'

// Each partition consumes consecutive files, in listing order. Trying both
// directions allows a wide still above two notes or a tall still beside them.
const partitions = [
  [],
  [[1]],
  [[2]],
  [[1, 2], [2, 1], [3]],
  [[2, 2], [1, 3], [3, 1], [4]],
]

/** null is a flexible page. Artwork always keeps its supplied aspect ratio.
 * Use the initial shape, never the live frame size or decoded thumbnails:
 * resizing the frame must not resize its contents on the next refresh. */
export function planSmallFolder(aspects: (number | null)[], portrait: boolean): Layout | null {
  const choices = partitions[aspects.length]
  if (!choices?.length || aspects.some(r => r !== null && (!Number.isFinite(r) || r <= 0))) return null
  const width = W0 - 2 * (PAD + 8)
  const height = portrait ? W0 * PORTRAIT_RATIO - HEAD - PAD : H0 - 2 * HEAD
  const pages = aspects.every(r => r === null)
  const gapX = 28, gapY = pages ? 30 : 44
  let best: Layout | null = null, bestScore = 0
  for (const columns of [false, true]) {
    const span = columns ? height : width, depth = columns ? width : height
    const across = columns ? gapY : gapX, between = columns ? gapX : gapY
    const ratios = aspects.map(r => r === null ? 0 : columns ? 1 / r : r)
    for (const counts of choices) {
      const room = depth - between * (counts.length - 1)
      let index = 0
      const bands = counts.map(count => {
        const start = index
        index += count
        const line = ratios.slice(start, index)
        const free = span - across * (count - 1)
        const fixed = line.reduce((sum, v) => sum + v, 0)
        const flexible = line.filter(v => !v).length
        const ideal = free / (fixed + flexible * (columns ? .85 : 1.2))
        return { line, free, fixed, flexible, ideal }
      })
      const natural = bands[0].ideal / bands.reduce((sum, b) => sum + b.ideal, 0)
      // One or two bands. Compare natural proportions with a short list of
      // balanced splits so a third item doesn't become an orphan thumbnail.
      const splits = bands.length === 1 ? [1] : [.5, .55, .45, .6, .4, natural]
      for (const split of splits) {
        const depths = bands.map((band, i) => {
          const allocated = room * (i ? 1 - split : split)
          if (!band.fixed) return allocated
          const minPage = Math.min(columns ? 210 : 320, band.free / (band.flexible + 1))
          const cap = (band.free - band.flexible * minPage) / band.fixed
          return Math.min(allocated, cap)
        })
        let offset = (room - depths.reduce((a, b) => a + b, 0)) / 2
        const cells: Cell[] = []
        for (const [i, band] of bands.entries()) {
          const thickness = depths[i]
          const spare = band.free - band.fixed * thickness
          let cursor = band.flexible ? 0 : spare / 2
          for (const ratio of band.line) {
            const length = ratio ? thickness * ratio : spare / band.flexible
            cells.push({
              x: PAD + 8 + (columns ? offset : cursor), y: HEAD + (columns ? cursor : offset),
              w: columns ? thickness : length, h: columns ? length : thickness,
            })
            cursor += length + across
          }
          offset += thickness + between
        }
        if (cells.some(c => c.w <= 0 || c.h <= 0)) continue
        // Reward occupied area, with diminishing returns so one large preview
        // cannot win at the cost of tiny neighbours or unreadably narrow pages.
        const score = cells.reduce((sum, c, i) => {
          const readable = aspects[i] === null ? Math.min(1, c.w / c.h / .7, c.h / c.w * 2.15) : 1
          return sum + Math.sqrt(c.w * c.h) * readable
        }, 0)
        if (score <= bestScore + .001) continue
        const longest = Math.max(...counts)
        bestScore = score
        best = { cells, rows: columns ? longest : counts.length, cols: columns ? counts.length : longest,
          cell: cells[0].w, cellH: cells[0].h }
      }
    }
  }
  return best
}
