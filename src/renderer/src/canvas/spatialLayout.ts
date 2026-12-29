import type { DirectoryLayout, LayoutItem } from '@core/directoryLayout'
import { W0, H0, PAD, HEAD, GAP, PORTRAIT_RATIO, type Layout } from './layout'

/** Uniform coordinate transforms keep nested images/text undistorted. Frames are independently sized. */
export interface SpatialNode {
  pos: { x: number; y: number }; s: number; width: number; height: number
  originX?: number; originY?: number; z?: number
  parent: SpatialNode | null; children: SpatialNode[] | null
  /** Words on the canvas. A folder reaches around them as well. */
  notes?: SpatialNode[]
  isNote?: boolean
}
export interface Geometry { x: number; y: number; width: number; height: number; scale: number; originX?: number; originY?: number; z?: number }
export const geometry = (n: SpatialNode): Geometry => ({ x: n.pos.x, y: n.pos.y, width: n.width * n.s, height: n.height * n.s, scale: n.s, originX: n.originX ?? 0, originY: n.originY ?? 0, z: n.z ?? 0 })
export function assignGeometry(n: SpatialNode, r: Geometry) {
  n.z = r.z ?? 0
  n.originX = r.originX ?? 0; n.originY = r.originY ?? 0
  n.pos = { x: r.x, y: r.y }; n.s = r.scale; n.width = r.width / r.scale; n.height = r.height / r.scale
}
export function snapshotGeometry(root: SpatialNode): Map<SpatialNode, Geometry> {
  const result = new Map<SpatialNode, Geometry>()
  const visit = (n: SpatialNode) => { result.set(n, geometry(n)); n.children?.forEach(visit); n.notes?.forEach(visit) }
  visit(root); return result
}
// Pointer moves and frame resizes can only affect these nodes and the containing frames.
export function dragSnapshot(node: SpatialNode, peers: SpatialNode[]) {
  const result = new Map<SpatialNode, Geometry>()
  for (const peer of peers) result.set(peer, geometry(peer))
  for (let n: SpatialNode | null = node; n; n = n.parent) result.set(n, geometry(n))
  return result
}

export function restoreGeometry(snapshot: Map<SpatialNode, Geometry>) { snapshot.forEach((r, n) => assignGeometry(n, r)) }
export function sameGeometry(a: Geometry, b: Geometry) { return (Object.keys(a) as (keyof Geometry)[]).every(k => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) < 1e-7) }
/** A node's content origin stays fixed even when its frame grows left/up. */
export const frameBox = (n: SpatialNode) => ({ ...geometry(n), x: n.pos.x + (n.originX ?? 0) * n.s, y: n.pos.y + (n.originY ?? 0) * n.s })
const overlaps = (a: Geometry, b: Geometry) => a.x < b.x + b.width + PAD && a.x + a.width + PAD > b.x && a.y < b.y + b.height + PAD && a.y + a.height + PAD > b.y

/** Find the nearest free position on either axis without shifting the existing artwork. */
export function placeNear(point: { x: number; y: number }, width: number, height: number, siblings: Geometry[], frame?: SpatialNode) {
  const x = point.x - width / 2, y = point.y - height / 2
  const box = { x, y, width, height, scale: 1 }
  if (!siblings.some(s => overlaps(s, box))) return { x, y }
  const candidates = []
  for (const axis of ['x', 'y'] as const) {
    const horizontal = axis === 'x'
    const intervals = siblings.filter(s => horizontal
      ? s.y < y + height + PAD && s.y + s.height + PAD > y
      : s.x < x + width + PAD && s.x + s.width + PAD > x)
      .map(s => [s[axis] - (horizontal ? width : height) - PAD, s[axis] + (horizontal ? s.width : s.height) + PAD])
      .sort((a,b) => a[0] - b[0])
    let low = box[axis], high = low
    for (const [a,b] of intervals) if (a < high && b > high) high = b
    for (const [a,b] of intervals.reverse()) if (a < low && b > low) low = a
    candidates.push({ x, y, [axis]: low }, { x, y, [axis]: high })
  }
  const score = (p: { x: number; y: number }) => {
    const distance = Math.hypot(p.x - x, p.y - y)
    if (!frame) return distance
    const left = frame.originX ?? 0, top = frame.originY ?? 0
    const growth = Math.max(0, left + PAD - p.x, p.x + width + PAD - left - frame.width) +
      Math.max(0, top + HEAD - p.y, p.y + height + PAD - top - frame.height)
    return distance + 3 * growth
  }
  return candidates.sort((a,b) => score(a) - score(b))[0]
}

// Origins may move past zero. The original default frame is not part of the artwork.
const minWidth = 240, minHeight = 160
/** Notes have no title above them that would need room. */
const NOTE_PAD = 12
interface Bounds { x: number; y: number; right: number; bottom: number }
export function contentBounds(n: SpatialNode) {
  return boundsOf(contents(n))
}
const contents = (n: SpatialNode) => n.notes?.length ? [...n.children ?? [], ...n.notes] : n.children ?? []
function boundsOf(children: SpatialNode[], base?: Bounds | null) {
  if (!children.length) return base ?? null
  let x = base?.x ?? Infinity, y = base?.y ?? Infinity
  let right = base?.right ?? -Infinity, bottom = base?.bottom ?? -Infinity
  for (const child of children) {
    const box = frameBox(child)
    x = Math.min(x, box.x - (child.isNote ? NOTE_PAD : PAD)); y = Math.min(y, box.y - (child.isNote ? NOTE_PAD : HEAD))
    const pad = child.isNote ? NOTE_PAD : PAD
    right = Math.max(right, box.x + box.width + pad); bottom = Math.max(bottom, box.y + box.height + pad)
  }
  return { x, y, right, bottom }
}
export function contentMinimum(n: SpatialNode) {
  const bounds = contentBounds(n)
  return {
    width: Math.max(minWidth, bounds ? bounds.right - (n.originX ?? 0) : 0),
    height: Math.max(minHeight, bounds ? bounds.bottom - (n.originY ?? 0) : 0),
  }
}
export function expandFrame(n: SpatialNode, bounds = contentBounds(n)) {
  const before = geometry(n)
  const x = n.originX ?? 0, y = n.originY ?? 0
  n.originX = bounds ? Math.min(x, bounds.x) : x
  n.originY = bounds ? Math.min(y, bounds.y) : y
  n.width = Math.max(minWidth, Math.max(x + n.width, bounds?.right ?? x) - n.originX)
  n.height = Math.max(minHeight, Math.max(y + n.height, bounds?.bottom ?? y) - n.originY)
  return !sameGeometry(before, geometry(n))
}

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Apply parent-space drag deltas to the restored frame. Children use the unchanged content transform. */
export function resizeFrame(n: SpatialNode, edge: ResizeEdge, dx: number, dy: number, bounds = contentBounds(n)) {
  const left = n.originX ?? 0, top = n.originY ?? 0
  const right = left + n.width, bottom = top + n.height
  let limited = false
  if (edge.includes('w')) {
    const target = left + dx / n.s
    n.originX = Math.min(target, right - minWidth, bounds?.x ?? Infinity)
    n.width = right - n.originX
    limited ||= n.originX < target
  } else if (edge.includes('e')) {
    const target = n.width + dx / n.s
    n.width = Math.max(target, minWidth, (bounds?.right ?? left) - left)
    limited ||= n.width > target
  }
  if (edge.includes('n')) {
    const target = top + dy / n.s
    n.originY = Math.min(target, bottom - minHeight, bounds?.y ?? Infinity)
    n.height = bottom - n.originY
    limited ||= n.originY < target
  } else if (edge.includes('s')) {
    const target = n.height + dy / n.s
    n.height = Math.max(target, minHeight, (bounds?.bottom ?? top) - top)
    limited ||= n.height > target
  }
  return limited
}

/** A picture keeps its shape. The corner across from the dragged one stays where it is, and
 * `seen` is where the picture shows inside its slot, which can be wider or taller. */
export function resizePicture(n: SpatialNode, edge: ResizeEdge, dx: number, dy: number, seen: Bounds) {
  const w = seen.right - seen.x, h = seen.bottom - seen.y, west = edge.includes('w'), north = edge.includes('n')
  const along = 1 + ((west ? -dx : dx) * w + (north ? -dy : dy) * h) / (w * w + h * h)
  const least = Math.min(1, 24 / Math.min(w, h)), most = Math.max(1, 4000 / Math.max(w, h))
  const factor = Math.max(least, Math.min(most, along))
  const x = west ? seen.right : seen.x, y = north ? seen.bottom : seen.y
  n.s *= factor
  n.pos = { x: x + (n.pos.x - x) * factor, y: y + (n.pos.y - y) * factor }
  return factor !== along
}

/** During a drag only the selected siblings and their ancestors can change.
 * Each frame starts at the gesture snapshot, so reversing a drag also removes
 * provisional growth. Directory refreshes are deferred until pointer release. */
export function dragExpansion(node: SpatialNode, peers: SpatialNode[]) {
  const chain: { frame: SpatialNode; moving: SpatialNode[]; fixed: Bounds | null }[] = []
  let moving = peers
  for (let frame = node.parent; frame; frame = frame.parent) {
    const selected = new Set(moving)
    const fixed = boundsOf(contents(frame).filter(child => !selected.has(child)))
    chain.push({ frame, moving, fixed })
    moving = [frame]
  }
  return () => {
    for (const { frame, moving, fixed } of chain) {
      if (!expandFrame(frame, boundsOf(moving, fixed))) break
    }
  }
}

/** Only the edited ancestor chain grows. Overlaps are intentional; siblings never move. */
export function bubbleLayout(changed: SpatialNode) {
  let child = changed
  while (child.parent) {
    const parent = child.parent
    if (!expandFrame(parent)) break
    child = parent
  }
}
export function setFrame(n: SpatialNode, width: number, height: number) {
  const min = contentMinimum(n)
  n.width = Math.max(min.width, width / n.s); n.height = Math.max(min.height, height / n.s)
}

/** Explicit arrange command: wrap at the current frame width, changing positions only.
 * Frame offsets and each child's content scale, dimensions and stacking remain untouched. */
export function arrangeChildren(n: SpatialNode, top = HEAD, rowGap = GAP) {
  const left = (n.originX ?? 0) + PAD, right = (n.originX ?? 0) + n.width - PAD
  let x = left, y = (n.originY ?? 0) + Math.max(HEAD, top), rowHeight = 0
  for (const child of n.children ?? []) {
    const box = frameBox(child)
    if (x > left && x + box.width > right) { x = left; y += rowHeight + rowGap; rowHeight = 0 }
    child.pos = { x: x - (child.originX ?? 0) * child.s, y: y - (child.originY ?? 0) * child.s }
    x += box.width + GAP; rowHeight = Math.max(rowHeight, box.height)
  }
  expandFrame(n); bubbleLayout(n)
}

// An unsaved two-file layout must not switch presets when its frame becomes tall or wide.
export type FolderShape = 'portrait' | 'default'
export function folderShape({ width, height }: { width: number; height: number }): FolderShape {
  return height > width * PORTRAIT_RATIO ? 'portrait' : 'default'
}
export interface LayoutChild extends SpatialNode { name: string; kind?: 'file' | 'dir'; autoLayoutShape?: FolderShape; entry: { id: string; seedSlot?:{id:string;name:string} } | null }
// Most entries resolve by name. Build a secondary index only if we actually
// need a rename fallback, once per document, preserving duplicate hard links.
export function layoutById(items?: Record<string, LayoutItem>) {
  let index: Map<string, LayoutItem[]> | undefined
  return (id: string, used?: Set<LayoutItem>) => {
    if (!items) return
    if (!index) {
      index = new Map()
      for (const item of Object.values(items)) {
        if (!item.id) continue
        const matches = index.get(item.id)
        if (matches) matches.push(item)
        else index.set(item.id, [item])
      }
    }
    return index.get(id)?.find(item => !used?.has(item))
  }
}

/** Stored coordinates win; new files fill free space without rearranging existing items. */
export function applyDirectoryLayout(children: LayoutChild[], fallback: Layout, document: DirectoryLayout | null) {
  const saved: SpatialNode[] = [], fresh: SpatialNode[] = []
  const used = new Set<LayoutItem>()
  const byId = layoutById(document?.items)
  children.forEach((n, i) => {
    const records = n.entry ? document?.items : document?.grouping?.groups
    const byName = records && Object.hasOwn(records, n.name) ? records[n.name] : undefined
    const slot=n.entry?.seedSlot
    const seedItem=slot && records && Object.hasOwn(records,slot.name) ? records[slot.name]:undefined
    const item = seedItem ?? byName ?? (n.entry ? byId(n.entry.id, used) : undefined)
    if (item) {
      used.add(item)
      assignGeometry(n, { ...item, scale: item.scale ?? item.width / W0 }); saved.push(n)
    } else {
      const c = fallback.cells[i]
      assignGeometry(n, { x: c.x, y: c.y, width: c.w, height: c.h, scale: c.w / W0 }); fresh.push(n)
    }
    if (n.kind === 'dir') {
      const shape = item?.autoLayoutShape
      n.autoLayoutShape = shape === 'portrait' || shape === 'default' ? shape : folderShape(n)
    }
  })
  if (document && saved.length && fresh.length) {
    // Newly added files inherit the collection's typical visual area instead of shrinking
    // with every increase in file count. Existing hand-placed nodes remain exact.
    const areas = saved.filter(n => (n as LayoutChild).kind === 'file').map(n => n.width * n.height * n.s * n.s).sort((a, b) => a - b)
    const area = areas[Math.floor(areas.length / 2)]
    if (area) for (const n of fresh) if ((n as LayoutChild).kind === 'file') {
      const factor = Math.sqrt(area / (n.width * n.height * n.s * n.s))
      n.s *= factor
    }
    const placed = saved.map(frameBox)
    let bottom = HEAD
    // New files do not land in an area that somebody has titled.
    for (const note of Object.values(document.notes ?? {})) bottom = Math.max(bottom, note.y + note.height + PAD)
    for (const p of placed) bottom = Math.max(bottom, p.y + p.height + PAD)
    // A bulk import into a hand-arranged folder cannot use month buckets.
    // Pack only the incoming items below the saved bounds, in stable order.
    if (fresh.length > 200) {
      const columns = Math.ceil(Math.sqrt(fresh.length))
      let x = PAD, top = bottom
      for (const [i, n] of fresh.entries()) {
        if (i % columns === 0) { x = PAD; top = bottom }
        const box = frameBox(n)
        n.pos = { x: x - (n.originX ?? 0) * n.s, y: top - (n.originY ?? 0) * n.s }
        x += box.width + PAD
        bottom = Math.max(bottom, top + box.height + PAD)
      }
      return
    }
    for (const n of fresh) {
      const r = frameBox(n)
      // Append new files in stable rows below existing items; saved frames stay untouched.
      if (placed.some(p => overlaps(p, r))) {
        r.x = PAD; r.y = bottom
        n.pos = { x: r.x, y: r.y }
      }
      bottom = Math.max(bottom, r.y + r.height + PAD)
      placed.push(r)
    }
  }
}
export const defaultExtent = { width: W0, height: H0 }

/** Stable layer ordering is shared by drawing and hit testing. */
export function paintOrder<T extends SpatialNode>(nodes: T[]) {
  for (let i = 1; i < nodes.length; i++) {
    if ((nodes[i - 1].z ?? 0) > (nodes[i].z ?? 0)) return [...nodes].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
  }
  return nodes
}
