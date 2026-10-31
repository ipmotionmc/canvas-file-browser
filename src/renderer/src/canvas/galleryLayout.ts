import { W0, H0, HEAD, PAD, GAP, type Cell, type Layout } from './layout'

/** A contact sheet is an initial placement, not a constraint on later free movement.
 * Rows share an image height. Captions have their own space; the last row never stretches.
 * Extreme panoramas use a bounded frame and are contained in it by the renderer. */
export function planGallery(aspects: number[], width = W0, top = HEAD, height = H0): Layout {
  if (!aspects.length) return { cols: 0, rows: 0, cell: 0, cellH: 0, cells: [] }
  const ratios = aspects.map(r => Number.isFinite(r) && r > 0 ? Math.max(.5, Math.min(2.4, r)) : 4 / 3)
  const available = Math.max(80, width - PAD * 2), caption = 22
  const pack = (target: number) => {
    const cells: Cell[] = []
    let start = 0, y = top, rows = 0, cols = 0
    while (start < ratios.length) {
      let end = start, sum = 0
      while (end < ratios.length) {
        const next = sum + ratios[end], count = end - start + 1
        if (end > start && next * target + GAP * (count - 1) > available) break
        sum = next; end++
      }
      const count = end - start
      const imageH = Math.min(target * (end === ratios.length ? 1 : 1.15), (available - GAP * (count - 1)) / sum)
      let x = PAD
      for (let i = start; i < end; i++) {
        const w = ratios[i] * imageH
        cells.push({ x, y, w, h: imageH + caption })
        x += w + GAP
      }
      y += imageH + caption + GAP; rows++; cols = Math.max(cols, count); start = end
    }
    return { cells, rows, cols, bottom: y - GAP + PAD, cell: target * 4 / 3, cellH: target + caption }
  }
  // Keep the default sheet within a directory's nominal frame when there is room.
  // Very dense sets may grow vertically instead of producing unreadable slivers.
  let low = 28, high = Math.min(180, available / Math.max(...ratios))
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2
    if (pack(mid).bottom <= height) low = mid; else high = mid
  }
  return pack(Math.min(low, high))
}
