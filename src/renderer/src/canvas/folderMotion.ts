import type { SpatialNode } from './spatialLayout'
import type { MediaRect } from './mediaGeometry'

type Bounds = ReturnType<typeof bounds>
const bounds = (node: SpatialNode) => ({
  x: node.originX ?? 0, y: node.originY ?? 0, w: node.width, h: node.height,
})
const same = (a: Bounds, b: Bounds) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
const duration = 210

/** Only interpolate the backing surface, in the directory's own coordinate
 * system. Child transforms, textures and the saved layout stay exact. */
export class FolderMotion {
  private changes = new WeakMap<SpatialNode, { start: number; from: Bounds; to: Bounds }>()
  private generation = 0
  private until = 0

  clear() {
    this.generation++
    this.until = 0
    this.changes = new WeakMap()
  }

  private current(node: SpatialNode, time: number) {
    if (time >= this.until) return
    const change = this.changes.get(node)
    if (!change) return
    const { start, from, to } = change
    if (time >= start + duration || !same(bounds(node), to)) {
      this.changes.delete(node)
      return
    }
    const k = (1 - Math.max(0, time - start) / duration) ** 3
    return { x: to.x + (from.x - to.x) * k, y: to.y + (from.y - to.y) * k,
      w: to.w + (from.w - to.w) * k, h: to.h + (from.h - to.h) * k }
  }

  capture(visible: SpatialNode[], time: number) {
    const generation = this.generation
    const snapshots = visible.map(node => ({ node, before: bounds(node), from: this.current(node, time) }))
    return (start: number) => {
      if (generation !== this.generation) return
      for (const { node, before, from } of snapshots) {
        const to = bounds(node)
        if (same(before, to)) continue
        this.changes.set(node, { from: from ?? before, to, start })
        this.until = start + duration
      }
    }
  }

  project(node: SpatialNode, rect: MediaRect, z: number, time: number): MediaRect {
    const frame = this.current(node, time)
    if (!frame) return rect
    return { x: rect.x + (frame.x - (node.originX ?? 0)) * z, y: rect.y + (frame.y - (node.originY ?? 0)) * z,
      w: frame.w * z, h: frame.h * z }
  }
}
