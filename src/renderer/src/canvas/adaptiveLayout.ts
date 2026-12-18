import { W0, H0, HEAD, PAD, GROUP_GAP, planGroupRows, type Cell, type Layout } from './layout'

// Use the directory listing only. No descendant reads and no viewport-dependent
// layout changes when the conversation panel opens or the view is resized.
export function planFolderColumns(counts: number[]): Layout | null {
  if (counts.length < 4 || counts.length > 24) return null
  const base = planGroupRows(counts.map(() => true))!
  const { cols, rows } = base
  const lines: number[][] = []
  let start = 0
  for (let row = 0; row < rows; row++) {
    const size = Math.ceil((counts.length - start) / (rows - row))
    lines.push(counts.slice(start, start + size))
    start += size
  }
  const weights = Array.from({ length: cols }, (_, column) => {
    const sizes = lines.filter(line => column < line.length).map(line => line[column])
    return 1 + sizes.reduce((n, count) => n + Math.log2(1 + Math.min(32, Math.max(0, count))), 0) * .14 / sizes.length
  })
  const largest = Math.max(...weights)
  if (largest - Math.min(...weights) < .06) return base
  const gap = GROUP_GAP.x, rowGap = GROUP_GAP.y, ratio = H0 / W0
  const unit = Math.min((W0 - 2 * PAD - (cols - 1) * gap) / weights.reduce((a,b) => a + b, 0),
    (H0 - HEAD - PAD - (rows - 1) * rowGap) / (rows * largest * ratio))
  const widths = weights.map(weight => weight * unit)
  const rowHeight = largest * unit * ratio
  const top = HEAD + (H0 - HEAD - PAD - rows * rowHeight - (rows - 1) * rowGap) / 2
  const cells: Cell[] = []
  for (let row = 0; row < rows; row++) {
    const line = widths.slice(0, lines[row].length)
    let x = (W0 - line.reduce((a,b) => a + b, 0) - (line.length - 1) * gap) / 2
    for (const w of line) {
      cells.push({ x, y: top + row * (rowHeight + rowGap), w, h: w * ratio })
      x += w + gap
    }
  }
  return { cells, rows, cols, cell: largest * unit, cellH: rowHeight }
}

interface RowOptions {
  width?: number
  top?: number
  bottom?: number
  justify?: boolean
}

interface Row {
  start: number
  end: number
  sum: number
  gaps: number
  height: number
}

// Fit rows to the same outer edges where possible. A very short line must
// never turn a single leftover thumbnail into the largest object on the board.
function sizeRows(lines: Row[], width: number, room: number, justify: boolean) {
  const shortest = Math.min(...lines.map(line => (width - line.gaps) / line.sum))
  if (!justify) {
    for (const line of lines) line.height = Math.min(shortest, room / lines.length)
    return
  }
  const limit = shortest * 1.55
  // Each uncapped row needs (span - gaps) / sum units of height. If a
  // sparse row hits the cap, redistribute the unused space to the others.
  let open = lines
  while (open.length) {
    let slope = 0, offset = 0
    for (const line of open) {
      slope += 1 / line.sum
      offset += line.gaps / line.sum
    }
    const span = Math.min(width, (room + offset) / slope)
    const remaining: Row[] = []
    for (const line of open) {
      line.height = (span - line.gaps) / line.sum
      if (line.height > limit) {
        line.height = limit
        room -= limit
      } else remaining.push(line)
    }
    if (remaining.length === open.length || span === width) break
    open = remaining
  }
}

// Partition consecutive files only. Minimum summed squared widths favours
// even lines across the entire sheet, including the last one. Bounded at 24.
export function planAssetRows(ratios: number[], options: RowOptions = {}): Layout | null {
  const n = ratios.length
  if (n < 2 || n > 24 || ratios.some(r => !Number.isFinite(r) || r <= 0)) return null
  const { width = W0, top = HEAD, bottom = H0, justify = false } = options
  const gap = 26, rowGap = 44, available = width - 2 * PAD
  const space = bottom - top - PAD
  if (available < 80 || space < 44) return null
  const sum = [0]
  for (const ratio of ratios) sum.push(sum.at(-1)! + ratio)
  const previous: number[][] = [[]]
  let costs = Array(n + 1).fill(Infinity)
  costs[0] = 0
  let best: Row[] = [], score = 0
  for (let k = 1; k <= n; k++) {
    const room = space - (k - 1) * rowGap
    if (room < 44 * k) break
    const next = Array(n + 1).fill(Infinity)
    previous[k] = []
    for (let end = k; end <= n; end++) {
      for (let start = k - 1; start < end; start++) {
        const free = available - gap * (end - start - 1)
        if (free <= 0) continue
        const cost = costs[start] + ((sum[end] - sum[start]) / free) ** 2
        // For equivalent partitions put the shorter line first. This stays
        // deterministic even when the ratios are repeating fractions.
        if (cost < next[end] - 1e-12) {
          next[end] = cost
          previous[k][end] = start
        }
      }
    }
    costs = next
    if (!Number.isFinite(costs[n])) continue
    const lines: Row[] = []
    let end = n
    for (let row = k; row > 0; row--) {
      const start = previous[row][end]
      lines.push({ start, end, sum: sum[end] - sum[start], gaps: gap * (end - start - 1), height: 0 })
      end = start
    }
    sizeRows(lines, available, room, justify)
    if (lines.some(line => !(line.height >= 44))) continue
    // Sum the square roots of visible areas. A large hero image cannot
    // compensate for a whole row of tiny neighbours.
    let quality = 0
    for (const line of lines) {
      for (let i = line.start; i < line.end; i++) quality += Math.sqrt(ratios[i]) * line.height
    }
    if (quality > score) { best = lines; score = quality }
  }
  if (!best.length) return null
  const cells: Cell[] = []
  const used = best.reduce((total, line) => total + line.height, 0) + rowGap * (best.length - 1)
  let y = top + (space - used) / 2, cols = 0
  for (const line of best.reverse()) {
    const h = line.height
    let x = (width - line.sum * h - line.gaps) / 2
    for (let i = line.start; i < line.end; i++) {
      const w = h * ratios[i]
      cells.push({ x, y, w, h })
      x += w + gap
    }
    cols = Math.max(cols, line.end - line.start)
    y += h + rowGap
  }
  return { cells, rows: best.length, cols, cell: cells[0].w, cellH: cells[0].h }
}
