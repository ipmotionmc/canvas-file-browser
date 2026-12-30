import type { DirectoryLayout, LayoutItem } from './directoryLayout'
import type { FileType } from './types'

/** One thing in a folder as it shows on the canvas. The box is in the folder's own units, not in pixels. */
export interface CanvasItem {
  name: string; kind: 'file' | 'dir'; type?: FileType
  x: number; y: number; w: number; h: number
  /** Things inside a folder. */
  count?: number
  mtime: number
  /** A generation that has no file yet. */
  state?: string
}
export interface CanvasFolder {
  path: string
  revision: string | null
  /** Every item with its place, including ones that were never arranged by hand. */
  view: DirectoryLayout
  frame: { x: number; y: number; w: number; h: number }
  root: boolean
  items: CanvasItem[]
}
export interface Box { x: number; y: number; w: number; h: number }
export type Side = 'right' | 'left' | 'above' | 'below'

const PAD = 28, GAP = 26
/** Folders in the first row need room for their titles. */
const headOf = (clusters: CanvasItem[][]) => clusters[0]?.[0]?.kind === 'dir' ? 96 : 56
/** Titles sit above folders, file names below files. */
const gapBelow = (dirs: boolean) => dirs ? 64 : 40
const CLUSTER_GAP = 40
/** People can zoom in, so things get smaller before a folder grows over what is next to it. Below COMPACT the gaps shrink as well. */
const COMPACT = 64, SMALLEST = 20

export const bounds = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y }
}
const placeOf = (folder: CanvasFolder, item: CanvasItem): LayoutItem => {
  const place = Object.hasOwn(folder.view.items, item.name) ? folder.view.items[item.name] : undefined
  if (!place) throw Error('目录内容已变化，请重新查看')
  return place
}
const scaleOf = (p: LayoutItem) => p.scale ?? p.width / 1000

/** Moves and resizes the visible box. A folder keeps its inside, a file its proportions. */
function toBox(folder: CanvasFolder, item: CanvasItem, box: { x: number; y: number; w: number }): LayoutItem {
  const place = placeOf(folder, item), f = box.w / item.w
  if (item.kind === 'file' && f !== 1) return { ...place, x: box.x, y: box.y, width: box.w, height: item.h * f, scale: box.w / 1000, originX: 0, originY: 0 }
  return { ...place, width: place.width * f, height: place.height * f, scale: scaleOf(place) * f,
    x: box.x + (place.x - item.x) * f, y: box.y + (place.y - item.y) * f }
}

function pack(clusters: CanvasItem[][], width: number, height: number, columns = Infinity) {
  const boxes = new Map<CanvasItem, Box>(), tight = Math.min(1, height / COMPACT)
  let y = 0, last = 0
  for (const [index, cluster] of clusters.entries()) {
    if (index) y += CLUSTER_GAP * tight
    for (let start = 0; start < cluster.length;) {
      let x = 0, end = start
      const row: Box[] = []
      while (end < cluster.length && row.length < columns) {
        const item = cluster[end], ratio = item.w / item.h
        const w = Math.min(width, height * (item.kind === 'dir' ? 1.5 : 1) * ratio)
        if (row.length && x + w > width + 1e-6) break
        const box = { x, y, w, h: w / ratio }
        row.push(box); boxes.set(item, box)
        x += w + GAP * tight; end++
      }
      const dirs = cluster.slice(start, end).some(i => i.kind === 'dir') || cluster[end]?.kind === 'dir'
      last = gapBelow(dirs) * tight
      y += Math.max(...row.map(b => b.h)) + last
      start = end
    }
  }
  return { boxes, bottom: y - last }
}

/** Lays a whole folder out in rows, one block of rows per cluster. Things are as large as the folder allows. */
export function arrangeFolder(folder: CanvasFolder, clusters: CanvasItem[][], columns?: number): DirectoryLayout {
  const filled = clusters.filter(c => c.length)
  const frame = folder.root ? { x: 0, y: 0, w: 1000, h: 700 } : folder.frame
  const head = headOf(filled), width = frame.w - PAD * 2, room = frame.h - head - PAD
  const fits = (height: number) => {
    const { boxes, bottom } = pack(filled, width, height, columns)
    if (bottom > room) return false
    // With a set number of columns the widest row decides the size.
    return !columns || filled.every(c => c.every((item, i) => i % columns === 0 || boxes.get(item)!.x > 0))
  }
  let low = 8, high = Math.max(SMALLEST, room)
  for (let i = 0; i < 24; i++) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle }
  let height = Math.max(low, SMALLEST)
  if (columns) {
    const widest = Math.max(...filled.flatMap(c => Array.from({ length: Math.ceil(c.length / columns) }, (_, r) =>
      c.slice(r * columns, (r + 1) * columns).reduce((sum, i) => sum + i.w / i.h * (i.kind === 'dir' ? 1.5 : 1), 0))))
    height = Math.min(height, (width - GAP * (columns - 1)) / widest)
  }
  const { boxes, bottom } = pack(filled, width, height, columns)
  const items = Object.assign(Object.create(null), folder.view.items) as Record<string, LayoutItem>
  for (const [item, box] of boxes) items[item.name] = { ...toBox(folder, item, { ...box, x: frame.x + PAD + box.x, y: frame.y + head + box.y }), z: 0 }
  return { ...folder.view, items, ...(folder.root && { canvas: { x: 0, y: 0, width: 1000, height: Math.max(700, head + bottom + PAD) } }) }
}

/** Clusters an agent named, followed by everything it left out, so nothing disappears under the arranged rows. */
export function clustersOf(folder: CanvasFolder, named: string[][], by: 'name' | 'time' | 'type' = 'name') {
  const items = new Map(folder.items.map(i => [i.name, i])), used = new Set<string>()
  const clusters = named.map(names => names.map(name => {
    const item = items.get(name)
    if (!item) throw Error(`「${name}」不在这个文件夹里`)
    if (used.has(name)) throw Error(`「${name}」重复出现`)
    used.add(name)
    return item
  }))
  const rest = folder.items.filter(i => !used.has(i.name))
  if (by === 'time') rest.sort((a, b) => a.mtime - b.mtime)
  const group = (i: CanvasItem) => i.kind === 'dir' ? 0 : by !== 'type' ? 1 : { image: 1, video: 2, audio: 3, text: 4, doc: 5, code: 6, plugin: 7 }[i.type ?? 'doc']
  const kinds = [...new Set(rest.map(group))].sort((a, b) => a - b)
  return [...clusters, ...kinds.map(kind => rest.filter(i => group(i) === kind))].filter(c => c.length)
}

export interface Placement { x?: number; y?: number; beside?: string; side?: Side; width?: number }
/** Moves some items together. They keep their arrangement among themselves, and everything else stays. */
export function placeItems(folder: CanvasFolder, names: string[], to: Placement): DirectoryLayout {
  const find = (name: string) => folder.items.find(i => i.name === name) ?? (() => { throw Error(`「${name}」不在这个文件夹里`) })()
  const moving = names.map(find), from = bounds(moving), f = to.width ? to.width / from.w : 1
  const size = { w: from.w * f, h: from.h * f }
  let x = to.x ?? from.x, y = to.y ?? from.y
  if (to.beside) {
    if (names.includes(to.beside)) throw Error('不能放在自己旁边')
    const near = find(to.beside), side = to.side ?? 'right'
    const folders = near.kind === 'dir' || moving.some(i => i.kind === 'dir')
    x = side === 'right' ? near.x + near.w + GAP : side === 'left' ? near.x - GAP - size.w : near.x
    y = side === 'below' ? near.y + near.h + gapBelow(folders) : side === 'above' ? near.y - gapBelow(folders) - size.h : near.y
  }
  const items = Object.assign(Object.create(null), folder.view.items) as Record<string, LayoutItem>
  let z = Math.max(0, ...Object.values(folder.view.items).map(i => i.z ?? 0))
  for (const item of moving) items[item.name] = { ...toBox(folder, item, { x: x + (item.x - from.x) * f, y: y + (item.y - from.y) * f, w: item.w * f }), z: ++z }
  return { ...folder.view, items }
}

/** The same folder with the places of another layout. */
export const withLayout = (folder: CanvasFolder, next: DirectoryLayout): CanvasItem[] => folder.items.map(item => {
  const old = placeOf(folder, item), place = next.items[item.name], f = place.width / old.width
  // A picture can be smaller than its slot, so keep its share of it.
  const at = (p: LayoutItem) => ({ x: p.x + (p.originX ?? 0) * scaleOf(p), y: p.y + (p.originY ?? 0) * scaleOf(p) })
  const from = at(old), to = at(place)
  return { ...item, x: to.x + (item.x - from.x) * f, y: to.y + (item.y - from.y) * f, w: item.w * f, h: item.h * f }
})

/** Pairs that cover each other by more than a sliver, which is what "messy" usually means. */
export function overlapping(items: CanvasItem[], limit = 12): [string, string][] {
  const found: [string, string][] = []
  const sorted = [...items].sort((a, b) => a.x - b.x)
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length && sorted[j].x < sorted[i].x + sorted[i].w; j++) {
    const a = sorted[i], b = sorted[j]
    const w = Math.min(a.x + a.w, b.x + b.w) - b.x, h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
    if (w > 0 && h > 0 && w * h > .02 * Math.min(a.w * a.h, b.w * b.h)) { found.push([a.name, b.name]); if (found.length === limit) return found }
  }
  return found
}
