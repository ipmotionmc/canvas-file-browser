import type { MediaRect } from './mediaGeometry'
import type { DirectoryView } from '@core/canvasGroups'
import { mapNotes, takeNotes } from '@core/canvasGroups'
import type { Entry } from '@core/types'
import { HEAD, PAD, W0 } from './layout'
import { selectionBounds } from './dragAlignment'
import { contentBounds, frameBox, placeNear, type SpatialNode } from './spatialLayout'

/** Trim only newly vacated edges. Keep intentional margins, the content origin
 * and every remaining child's world transform. Never mutate the live scene. */
export function trimmedFrame(source: SpatialNode, remaining: SpatialNode[]) {
  const before = contentBounds(source)
  if (!before) return
  const after = contentBounds({ ...source, children: remaining })
  const left = source.originX ?? 0, top = source.originY ?? 0
  const right = left + source.width, bottom = top + source.height
  const trim = (start: number, end: number, lo: number, hi: number, min: number) => {
    const size = Math.max(min, Math.min(end, hi) - Math.max(start, lo))
    return { origin: Math.max(start, Math.min(lo, end - size)), size }
  }
  const horizontal = trim(left, right,
    after && before.x - left <= PAD ? after.x : left,
    right - before.right <= PAD ? after?.right ?? left : right, 240)
  const vertical = trim(top, bottom,
    after && before.y - top <= PAD ? after.y : top,
    bottom - before.bottom <= PAD ? after?.bottom ?? top : bottom, 160)
  if (source.width - horizontal.size < 1 && source.height - vertical.size < 1) return
  return { originX: horizontal.origin, originY: vertical.origin,
    width: horizontal.size * source.s, height: vertical.size * source.s }
}

/** Translate the union once. Independent collision resolution would scatter
 * a storyboard and distort the distances between selected frames. */
export function placeTransfer(source: DirectoryView, destination: DirectoryView, entries: Entry[],
  target: SpatialNode, factor: number, center: { x: number; y: number }, lift: boolean) {
  const rows = entries.map(e => {
    const item = source.view.items[e.name]
    if (!item || item.id !== e.id) throw Error('文件已变化，请重新选择')
    const scale = (item.scale ?? item.width / W0) * factor
    const x = item.x * factor, y = item.y * factor
    return { e, item, scale, x, y, w: item.width * factor, h: item.height * factor }
  })
  const box = selectionBounds(rows.map(r => ({ x: r.x + (r.item.originX ?? 0) * r.scale,
    y: r.y + (r.item.originY ?? 0) * r.scale, w: r.w, h: r.h })))
  const { dx, dy, topZ } = transferOffset(target, box, center, lift)
  let z = topZ
  const [stay, go] = takeNotes(source.view, entries.map(e => e.name))
  if (go) {
    if (stay) source.view.notes = stay; else delete source.view.notes
    destination.view.notes = { ...destination.view.notes, ...mapNotes(go, factor, dx, dy) }
  }
  for (const { e, item, x, y, scale, w, h } of rows) {
    delete source.view.items[e.name]
    if (/\.(csv|tsv)$/i.test(e.name)) delete source.view.items[e.name + '.schema.json']
    destination.view.items[e.name] = { ...item, x: x + dx, y: y + dy, width: w, height: h, scale, z: ++z }
  }
}

// Shared by the hover preview and the eventual filesystem transaction.
export function transferOffset(target: SpatialNode, box: MediaRect, center: { x: number; y: number }, lift = false) {
  const siblings = (target.children ?? []).map(frameBox)
  const clamp = (n: number, min: number, max: number) => min > max ? (min + max) / 2 : Math.max(min, Math.min(max, n))
  const left = target.originX ?? 0, top = target.originY ?? 0
  const point = !target.parent || lift ? center : {
    x: clamp(center.x, left + PAD + box.w / 2, left + target.width - PAD - box.w / 2),
    y: clamp(center.y, top + HEAD + box.h / 2, top + target.height - PAD - box.h / 2),
  }
  // The lift preview already resolved collisions in screen space.
  const preview = { x: center.x - box.w / 2, y: center.y - box.h / 2 }
  const clear = lift && !siblings.some(s => preview.x < s.x + s.width && preview.x + box.w > s.x &&
    preview.y < s.y + s.height && preview.y + box.h > s.y)
  const free = clear ? preview : placeNear(point, box.w, box.h, siblings, target.parent ? target : undefined)
  const dx = free.x - box.x, dy = free.y - box.y
  return { dx, dy, topZ: siblings.reduce((max, n) => Math.max(max, n.z ?? 0), 0) }
}
