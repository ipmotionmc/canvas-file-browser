// 布局只依赖条目数与每个子项占几格，不依赖子内容

export const W0 = 1000, H0 = 700          // 每个文件夹在自身坐标系中的尺寸
export const PAD = 28, HEAD = 56, GAP = 18
export const INNER_W = W0 - PAD * 2, INNER_H = H0 - HEAD - PAD

export interface Cell { x: number; y: number; w: number; h: number }
export interface Layout { cols: number; rows: number; cell: number; cellH: number; cells: Cell[] }

/** 文件夹按条目数占 1×1 / 2×2 / 3×3 格 */
export function spanFor(count: number) { return count <= 12 ? 1 : count <= 80 ? 2 : 3 }

/** 每个子项占 span×span 格，逐行首次适配；从最少列数开始找能放进父框内区的方案 */
export function planGrid(spans: number[]): Layout {
  const maxSpan = Math.max(1, ...spans)
  let last: Layout | null = null
  for (let cols = maxSpan; cols <= 48; cols++) {
    const cell = (INNER_W - GAP * (cols - 1)) / cols, cellH = cell * H0 / W0
    const occ: boolean[][] = []; const cells: Cell[] = []; let rows = 0
    const free = (r: number, c: number, s: number) => {
      for (let i = 0; i < s; i++) { const row = occ[r + i]; if (row) for (let j = 0; j < s; j++) if (row[c + j]) return false }
      return true
    }
    const mark = (r: number, c: number, s: number) => {
      for (let i = 0; i < s; i++) { if (!occ[r + i]) occ[r + i] = new Array(cols).fill(false); for (let j = 0; j < s; j++) occ[r + i][c + j] = true }
    }
    for (const s of spans) {
      let placed = false
      for (let r = 0; !placed; r++) for (let c = 0; c + s <= cols; c++) if (free(r, c, s)) {
        mark(r, c, s)
        const w = s * cell + (s - 1) * GAP
        cells.push({ x: PAD + c * (cell + GAP), y: HEAD + r * (cellH + GAP), w, h: w * H0 / W0 })
        rows = Math.max(rows, r + s); placed = true; break
      }
    }
    last = { cols, rows, cell, cellH, cells }
    if (rows * cellH + (rows - 1) * GAP <= INNER_H) return last
  }
  return last!
}

/** Small directories read as a collection of objects, with breathing room between groups.
 * Rows have different origins and bounded offsets; hit testing still uses the same rectangles.
 * Large directories retain the compact layout and existing automatic grouping.
 */
export function planMap(weights: number[]): Layout {
  if (weights.length > 32) return planGrid(weights.map(() => 1))
  if (!weights.length) return { cols: 0, rows: 0, cell: 0, cellH: 0, cells: [] }
  const gap = 36, drift = 18, inset = 42, top = 92, bottom = 40
  const availableW = W0 - inset * 2, availableH = H0 - top - bottom
  let best: Layout | null = null, bestSize = 0
  for (let cols = 1; cols <= weights.length; cols++) {
    const rowCount = Math.ceil(weights.length / cols)
    let start = 0
    const rows = Array.from({ length: rowCount }, (_, row) => {
      const count = Math.floor(weights.length / rowCount) + (row < weights.length % rowCount ? 1 : 0)
      const items = weights.slice(start, start + count); start += count
      return items
    })
    const units = rows.reduce((sum, row) => sum + Math.max(...row) * H0 / W0, 0)
    const size = Math.min(420, (availableH - gap * (rows.length - 1) - drift * rows.length) / units,
      ...rows.map(row => (availableW - gap * (row.length - 1)) / row.reduce((a, b) => a + b, 0)))
    if (size <= bestSize) continue
    bestSize = size
    const cells: Cell[] = []
    let y = top + (availableH - units * size - gap * (rows.length - 1) - drift * rows.length) / 2
    rows.forEach((row, r) => {
      const height = Math.max(...row) * size * H0 / W0
      const width = row.reduce((a, b) => a + b, 0) * size + gap * (row.length - 1)
      let x = inset + (availableW - width) * (r % 2 ? 0.65 : 0.35)
      row.forEach((weight, c) => {
        const w = weight * size, h = w * H0 / W0
        const offset = (height - h + drift) * [0.15, 0.85, 0.4][(r + c) % 3]
        cells.push({ x, y: y + offset, w, h })
        x += w + gap
      })
      y += height + gap + drift
    })
    best = { cols, rows: rows.length, cell: size, cellH: size * H0 / W0, cells }
  }
  return best!
}
