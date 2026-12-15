// 布局只依赖条目数与每个子项占几格，不依赖子内容

export const W0 = 1000, H0 = 700          // 每个文件夹在自身坐标系中的尺寸
export const PAD = 28, HEAD = 56, GAP = 18
export const INNER_W = W0 - PAD * 2, INNER_H = H0 - HEAD - PAD
export const GROUP_GAP = { x: 36, y: 64 } as const
export const PORTRAIT_RATIO = 1.7

export interface Cell { x: number; y: number; w: number; h: number }
export interface Layout { cols: number; rows: number; cell: number; cellH: number; cells: Cell[] }

/** 文件夹按条目数占 1×1 / 2×2 / 3×3 格 */
export function spanFor(count: number) { return count <= 12 ? 1 : count <= 80 ? 2 : 3 }

/** Unit cells occupy consecutive slots. Choose the same first fitting column
 * count as planGrid without building occupancy maps for every candidate. */
export function uniformGrid(count: number): Layout {
  let cols = 1
  for (; cols < 48; cols++) {
    const h = (INNER_W - GAP * (cols - 1)) / cols * H0 / W0
    const rows = Math.ceil(count / cols)
    if (rows * h + (rows - 1) * GAP <= INNER_H) break
  }
  const cell = (INNER_W - GAP * (cols - 1)) / cols, cellH = cell * H0 / W0
  const cells = Array.from({ length: count }, (_, i) => ({
    x: PAD + i % cols * (cell + GAP), y: HEAD + Math.floor(i / cols) * (cellH + GAP),
    w: cell, h: cellH,
  }))
  return { cols, rows: Math.ceil(count / cols), cell, cellH, cells }
}

/** 每个子项占 span×span 格，逐行首次适配；从最少列数开始找能放进父框内区的方案 */
export function planGrid(spans: number[]): Layout {
  if (spans.every(s => s === 1)) return uniformGrid(spans.length)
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
  if (weights.length > 32) return uniformGrid(weights.length)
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

/** Asymmetric starting positions for small collections. Saved geometry always wins. */
export function planWorkbench(count: number, folders: boolean, shape: 'map' | 'portrait' | 'default' = 'default'): Layout | null {
  const presets = folders ? [
    [],
    [[55,56,875,613]],
    [[28,56,510,357], [574,365,398,279]],
    [[28,56,500,350], [624,186,348,244], [188,470,288,202]],
  ] : [
    [],
    [[46,106,908,510]],
    [[34,146,450,436], [516,146,450,436]],
    [[34,94,532,540], [598,94,368,254], [598,380,368,254]],
    [[34,94,450,254], [516,94,450,254], [34,380,450,254], [516,380,450,254]],
    [[30,106,560,306], [620,106,350,133], [620,279,350,133], [30,452,400,180], [460,452,510,180]],
    [[30,100,614,312], [674,100,296,135], [674,277,296,135], [30,456,292,170], [354,456,290,170], [674,456,296,170]],
  ]
  // The top-level map can grow beyond H0. Portrait columns fit the two-item case.
  if (shape === 'map' && folders && count === 3)
    presets[count] = [[28,56,600,432], [695,191,277,486], [132,552,448,314]]
  if (shape === 'portrait' && !folders && count === 2)
    presets[count] = [[65,214,870,655],[65,976,870,655]]
  const preset = presets[count]
  if (!preset?.length) return null
  const cells = preset.map(([x,y,w,h]) => ({x,y,w,h}))
  return {cols:count,rows:1,cell:cells[0].w,cellH:cells[0].h,cells}
}

/** Align group edges and reserve a separate row for loose files. Cells keep
 * their source indexes for selection, keyboard traversal and saved layouts. */
export function planGroupRows(directories: boolean[]): Layout | null {
  if (directories.length < 4 || directories.length > 32 || !directories.some(Boolean)) return null
  const groups: number[] = [], files: number[] = []
  directories.forEach((dir, index) => (dir ? groups : files).push(index))
  const cells: Cell[] = []
  const gap = 32, rowGap = 36, groupGap = GROUP_GAP.y
  const top = files.length ? 88 : HEAD
  const ratio = H0 / W0
  const partition = (items: number[], rows: number) => {
    const lines = []
    let start = 0
    for (let i = 0; i < rows; i++) {
      const end = start + Math.ceil((items.length - start) / (rows - i))
      lines.push(items.slice(start, end))
      start = end
    }
    return lines
  }
  let best = 0, groupRows = 1, fileRows = 0
  for (let g = 1; g <= groups.length; g++) {
    for (let f = files.length ? 1 : 0; f <= files.length; f++) {
      const groupCols = Math.ceil(groups.length / g), fileCols = f ? Math.ceil(files.length / f) : 0
      const availableH = H0 - PAD - top - (g - 1) * groupGap - f * rowGap
      const size = Math.min(
        availableH / ((g * 1.35 + f) * ratio),
        (INNER_W - (groupCols - 1) * gap) / (groupCols * 1.35),
        f ? (INNER_W - (fileCols - 1) * gap) / fileCols : Infinity
      )
      if (size > best) { best = size; groupRows = g; fileRows = f }
    }
  }
  if (!best) return null
  const used = (groupRows * 1.35 + fileRows) * best * ratio + (groupRows - 1) * groupGap + fileRows * rowGap
  let y = top + (H0 - PAD - top - used) / 2
  const place = (line: number[], w: number, after: number) => {
    const left = (W0 - (w + gap) * line.length + gap) / 2
    line.forEach((index, i) => { cells[index] = { x: left + i * (w + gap), y, w, h: w * ratio } })
    y += w * ratio + after
  }
  partition(groups, groupRows).forEach((line, i) => place(line, best * 1.35, i + 1 === groupRows ? rowGap : groupGap))
  partition(files, fileRows).forEach(line => place(line, best, rowGap))
  return { cells, rows: groupRows + fileRows, cols: Math.max(Math.ceil(groups.length / groupRows),
    fileRows ? Math.ceil(files.length / fileRows) : 0), cell: best, cellH: best * ratio }
}
