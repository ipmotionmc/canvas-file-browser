import type { DirectoryLayout, LayoutItem } from '@core/directoryLayout'
import { W0, H0, PAD, HEAD, type Layout } from './layout'

/** Uniform coordinate transforms keep nested images/text undistorted. Frames are independently sized. */
export interface SpatialNode {
  pos: { x: number; y: number }; s: number; width: number; height: number
  parent: SpatialNode | null; children: SpatialNode[] | null
}
export interface Geometry { x: number; y: number; width: number; height: number; scale: number }
export const geometry = (n: SpatialNode): Geometry => ({ x: n.pos.x, y: n.pos.y, width: n.width * n.s, height: n.height * n.s, scale: n.s })
export function assignGeometry(n: SpatialNode, r: Geometry) {
  n.pos = { x: r.x, y: r.y }; n.s = r.scale; n.width = r.width / r.scale; n.height = r.height / r.scale
}
export function snapshotGeometry(root: SpatialNode): Map<SpatialNode, Geometry> {
  const result = new Map<SpatialNode, Geometry>()
  const visit = (n: SpatialNode) => { result.set(n, geometry(n)); n.children?.forEach(visit) }
  visit(root); return result
}
export function restoreGeometry(snapshot: Map<SpatialNode, Geometry>) { snapshot.forEach((r, n) => assignGeometry(n, r)) }
export function sameGeometry(a: Geometry, b: Geometry) { return (Object.keys(a) as (keyof Geometry)[]).every(k => Math.abs(a[k] - b[k]) < 1e-7) }
const overlaps = (a: Geometry, b: Geometry) => a.x < b.x + b.width + PAD && a.x + a.width + PAD > b.x && a.y < b.y + b.height + PAD && a.y + a.height + PAD > b.y

/** The edited item has priority. Move colliding siblings right/down, never resize them.
 * Each accepted rectangle is fixed, so the algorithm terminates without push-back cycles. */
export function pushApart(nodes: SpatialNode[], priority: SpatialNode) {
  const placed = [geometry(priority)]
  for (const n of nodes) {
    if (n === priority) continue
    const rect = geometry(n)
    for (;;) {
      const collision = placed.find(other => overlaps(rect, other))
      if (!collision) break
      const dx = collision.x + collision.width + PAD - rect.x
      const dy = collision.y + collision.height + PAD - rect.y
      if (dx < dy) rect.x += dx; else rect.y += dy
    }
    n.pos = { x: rect.x, y: rect.y }; placed.push(rect)
  }
}
export function contentMinimum(n: SpatialNode) {
  return (n.children ?? []).reduce((size, child) => ({
    width: Math.max(size.width, child.pos.x + child.width * child.s + PAD),
    height: Math.max(size.height, child.pos.y + child.height * child.s + PAD),
  }), { width: 240, height: 160 })
}
/** Bubble extent changes only along the edited branch. Containers never shrink implicitly. */
export function bubbleLayout(changed: SpatialNode) {
  let child = changed
  while (child.parent) {
    const parent = child.parent
    pushApart(parent.children ?? [], child)
    const min = contentMinimum(parent)
    const grew = min.width > parent.width || min.height > parent.height
    parent.width = Math.max(parent.width, min.width); parent.height = Math.max(parent.height, min.height)
    if (!grew) break
    child = parent
  }
}
export function setFrame(n: SpatialNode, width: number, height: number) {
  const min = contentMinimum(n)
  n.width = Math.max(min.width, width / n.s); n.height = Math.max(min.height, height / n.s)
}

export interface LayoutChild extends SpatialNode { name: string; entry: { id: string } | null }
/** Stored coordinates win; new files fill free space without rearranging existing items. */
export function applyDirectoryLayout(children: LayoutChild[], fallback: Layout, document: DirectoryLayout | null) {
  const saved: SpatialNode[] = [], fresh: SpatialNode[] = []
  const used = new Set<LayoutItem>()
  children.forEach((n, i) => {
    const byName = document && Object.hasOwn(document.items, n.name) ? document.items[n.name] : undefined
    const item = byName ?? (n.entry ? Object.values(document?.items ?? {}).find(r => r.id === n.entry!.id && !used.has(r)) : undefined)
    if (item) {
      used.add(item)
      assignGeometry(n, { ...item, scale: item.scale ?? item.width / W0 }); saved.push(n)
    } else {
      const c = fallback.cells[i]
      assignGeometry(n, { x: c.x, y: c.y, width: c.w, height: c.h, scale: c.w / W0 }); fresh.push(n)
    }
  })
  if (document && saved.length) {
    const placed = saved.map(geometry)
    for (const n of fresh) {
      const r = geometry(n)
      // Append new files in stable rows below existing items; saved frames stay untouched.
      if (placed.some(p => overlaps(p, r))) {
        r.x = PAD; r.y = Math.max(HEAD, ...placed.map(p => p.y + p.height + PAD))
        n.pos = { x: r.x, y: r.y }
      }
      placed.push(r)
    }
  }
}
export const defaultExtent = { width: W0, height: H0 }
