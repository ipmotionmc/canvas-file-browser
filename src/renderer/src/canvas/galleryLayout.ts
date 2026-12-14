import { W0, H0, HEAD, PAD, GAP, type Cell, type Layout } from './layout'

// A single portrait takes one column alongside up to three stacked landscapes.
// Keep each cell at its original index so the file order and saved positions win.
export function planPortraitColumn(ratios: number[]): Layout | null {
  if (ratios.length < 2 || ratios.length > 4) return null
  const portrait = ratios.findIndex(r => r < 1)
  if (portrait < 0 || ratios.some((r, i) => !(r > 0 && Number.isFinite(r)) || (r < 1 && i !== portrait))) return null
  const rows = ratios.length - 1, gap = 42
  const stack = ratios.reduce((sum, r, i) => i === portrait ? sum : sum + 1 / r, 0)
  const spacing = (rows - 1) * gap
  const height = Math.min(H0 - HEAD - PAD - 24, (W0 - PAD * 2 - gap + spacing / stack) / (ratios[portrait] + 1 / stack))
  const narrow = height * ratios[portrait], wide = (height - spacing) / stack
  const left = (W0 - narrow - wide - gap) / 2, top = (H0 - height) / 2 + 8
  let y = top
  const cells = ratios.map((r, i) => {
    if (i === portrait) return { x: left + wide + gap, y: top, w: narrow, h: height }
    const cell = { x: left, y, w: wide, h: wide / r }
    y += cell.h + gap
    return cell
  })
  return { cells, rows, cols: 2, cell: wide, cellH: height }
}

/** A contact sheet is an initial placement, not a constraint on later free movement.
 * Rows share an image height. Captions are outside the node, in the row gap.
 * Original aspect ratios are retained, including panoramas and tall portraits. */
export function planGallery(aspects: number[], width = W0, top = HEAD, height = H0): Layout {
  if (!aspects.length) return { cols: 0, rows: 0, cell: 0, cellH: 0, cells: [] }
  const ratios = aspects.map(r => Number.isFinite(r) && r > 0 ? r : 4 / 3)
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
        cells.push({ x, y, w, h: imageH })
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

/** Choose the largest common height for a short run of upright shots. Only
 * use metadata known before paint, so thumbnail arrivals never move a shot. */
export function planPortraitRows(ratios: number[], width = W0, top = HEAD, bottom = H0): Layout | null {
  if (ratios.length < 2 || ratios.length > 24 || !ratios.every(r => r > 0 && r < 1)) return null
  const gapX = 26, gapY = 44
  let best: Layout | null = null
  for (let rows = 1; rows <= ratios.length; rows++) {
    let height = (bottom - top - PAD - gapY * (rows - 1)) / rows
    if (height <= (best?.cellH ?? 0)) break
    const lines = []
    let start = 0
    for (let row = 0; row < rows; row++) {
      const count = Math.ceil((ratios.length - start) / (rows - row))
      const line = ratios.slice(start, start + count)
      const sum = line.reduce((a, b) => a + b, 0)
      height = Math.min(height, (width - 2 * PAD - gapX * (count - 1)) / sum)
      lines.push({ line, sum })
      start += count
    }
    if (height <= (best?.cellH ?? 0)) continue
    const cells: Cell[] = []
    let y = top + (bottom - top - PAD - height * rows - gapY * (rows - 1)) / 2
    for (const { line, sum } of lines) {
      let x = (width - sum * height - gapX * (line.length - 1)) / 2
      for (const ratio of line) {
        const w = ratio * height
        cells.push({ x, y, w, h: height })
        x += w + gapX
      }
      y += height + gapY
    }
    best = { cells, rows, cols: lines[0].line.length, cell: cells[0].w, cellH: height }
  }
  return best && best.cellH >= 48 ? best : null
}
