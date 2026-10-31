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
