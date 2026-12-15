import { frameBox, paintOrder, type SpatialNode } from './spatialLayout'

// Directory-local coordinates never change during a pan or zoom. Store ranks
// in paint order, not copies of the nodes, so overlapping files stay stable.
const MAX_CELLS_PER_ITEM = 32
export class ViewportIndex<T extends SpatialNode> {
  readonly order: T[]
  private cells: number[][]
  private wide: number[] = []
  private side: number
  private left = Infinity
  private top = Infinity
  private dx: number
  private dy: number

  constructor(readonly children: T[]) {
    this.order = paintOrder(children)
    const boxes = this.order.map(frameBox)
    let right = -Infinity, bottom = -Infinity
    for (const b of boxes) {
      this.left = Math.min(this.left, b.x)
      this.top = Math.min(this.top, b.y)
      right = Math.max(right, b.x + b.width)
      bottom = Math.max(bottom, b.y + b.height)
    }
    this.side = Math.max(1, Math.min(128, Math.ceil(Math.sqrt(children.length / 6))))
    this.dx = (right - this.left) / this.side || 1
    this.dy = (bottom - this.top) / this.side || 1
    this.cells = Array.from({ length: this.side ** 2 }, () => [])
    boxes.forEach((b, rank) => {
      const x0 = this.col(b.x), x1 = this.col(b.x + b.width)
      const y0 = this.row(b.y), y1 = this.row(b.y + b.height)
      // A full-size backdrop should not appear in every bucket.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS_PER_ITEM) {
        this.wide.push(rank)
        return
      }
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) this.cells[y * this.side + x].push(rank)
    })
  }

  private col(x: number) { return Math.max(0, Math.min(this.side - 1, Math.floor((x - this.left) / this.dx))) }
  private row(y: number) { return Math.max(0, Math.min(this.side - 1, Math.floor((y - this.top) / this.dy))) }

  // The renderer still performs precise clipping, including filename overhang.
  candidates(left: number, top: number, right: number, bottom: number): T[] {
    const x0 = this.col(left), x1 = this.col(right), y0 = this.row(top), y1 = this.row(bottom)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) >= this.cells.length / 3) return this.order
    const ranks = new Set(this.wide)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (const rank of this.cells[y * this.side + x]) ranks.add(rank)
      }
    }
    return [...ranks].sort((a, b) => a - b).map(rank => this.order[rank])
  }

  topAt(x: number, y: number, contains: (x: number, y: number, item: T) => boolean) {
    let best = -1
    for (const ranks of [this.wide, this.cells[this.row(y) * this.side + this.col(x)]]) {
      for (let i = ranks.length - 1; i >= 0 && ranks[i] > best; i--) {
        if (contains(x, y, this.order[ranks[i]])) { best = ranks[i]; break }
      }
    }
    return this.order[best] as T | undefined
  }
}
