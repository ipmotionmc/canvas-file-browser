import type { DirectoryLayout, LayoutItem } from '@core/directoryLayout'
import { W0, H0, PAD, HEAD, type Layout } from './layout'

/** Uniform coordinate transforms keep nested images/text undistorted. Frames are independently sized. */
export interface SpatialNode {
  pos: { x: number; y: number }; s: number; width: number; height: number
  originX?: number; originY?: number
  parent: SpatialNode | null; children: SpatialNode[] | null
}
export interface Geometry { x: number; y: number; width: number; height: number; scale: number; originX?: number; originY?: number }
export const geometry = (n: SpatialNode): Geometry => ({ x: n.pos.x, y: n.pos.y, width: n.width * n.s, height: n.height * n.s, scale: n.s, originX: n.originX ?? 0, originY: n.originY ?? 0 })
export function assignGeometry(n: SpatialNode, r: Geometry) {
  n.originX = r.originX ?? 0; n.originY = r.originY ?? 0
  n.pos = { x: r.x, y: r.y }; n.s = r.scale; n.width = r.width / r.scale; n.height = r.height / r.scale
}
export function snapshotGeometry(root: SpatialNode): Map<SpatialNode, Geometry> {
  const result = new Map<SpatialNode, Geometry>()
  const visit = (n: SpatialNode) => { result.set(n, geometry(n)); n.children?.forEach(visit) }
  visit(root); return result
}
export function restoreGeometry(snapshot: Map<SpatialNode, Geometry>) { snapshot.forEach((r, n) => assignGeometry(n, r)) }
export function sameGeometry(a: Geometry, b: Geometry) { return (Object.keys(a) as (keyof Geometry)[]).every(k => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) < 1e-7) }
/** A node's content origin stays fixed even when its frame grows left/up. */
export const frameBox = (n: SpatialNode) => ({ ...geometry(n), x: n.pos.x + (n.originX ?? 0) * n.s, y: n.pos.y + (n.originY ?? 0) * n.s })
const overlaps = (a: Geometry, b: Geometry) => a.x < b.x + b.width + PAD && a.x + a.width + PAD > b.x && a.y < b.y + b.height + PAD && a.y + a.height + PAD > b.y

/** The edited item has priority. Move colliding siblings right/down, never resize them.
 * Each accepted rectangle is fixed, so the algorithm terminates without push-back cycles. */
export function pushApart(nodes: SpatialNode[], priority: SpatialNode) {
  const placed = [frameBox(priority)]
  for (const n of nodes) {
    if (n === priority) continue
    const rect = frameBox(n), originalX = rect.x, originalY = rect.y
    for (;;) {
      const collision = placed.find(other => overlaps(rect, other))
      if (!collision) break
      const dx = collision.x + collision.width + PAD - rect.x
      const dy = collision.y + collision.height + PAD - rect.y
      if (dx < dy) rect.x += dx; else rect.y += dy
    }
    n.pos = { x: n.pos.x + rect.x - originalX, y: n.pos.y + rect.y - originalY }; placed.push(rect)
  }
}
export function contentBounds(n: SpatialNode) {
  let x = 0, y = 0, right = 240, bottom = 160
  for (const child of n.children ?? []) {
    const box = frameBox(child)
    x = Math.min(x, box.x - PAD); y = Math.min(y, box.y - HEAD)
    right = Math.max(right, box.x + box.width + PAD); bottom = Math.max(bottom, box.y + box.height + PAD)
  }
  return { x, y, right, bottom }
}
export function contentMinimum(n: SpatialNode) {
  const bounds = contentBounds(n)
  return { width: bounds.right - (n.originX ?? 0), height: bounds.bottom - (n.originY ?? 0) }
}
export function expandFrame(n: SpatialNode) {
  const before = geometry(n), bounds = contentBounds(n)
  const right = Math.max((n.originX ?? 0) + n.width, bounds.right)
  const bottom = Math.max((n.originY ?? 0) + n.height, bounds.bottom)
  n.originX = Math.min(n.originX ?? 0, bounds.x); n.originY = Math.min(n.originY ?? 0, bounds.y)
  n.width = right - n.originX; n.height = bottom - n.originY
  return !sameGeometry(before, geometry(n))
}
/** Grow in all four directions, without rebasing children or moving their content origins. */
export function bubbleLayout(changed: SpatialNode) {
  let child = changed
  while (child.parent) {
    const parent = child.parent
    pushApart(parent.children ?? [], child)
    if (!expandFrame(parent)) break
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
    const placed = saved.map(frameBox)
    for (const n of fresh) {
      const r = frameBox(n)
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
