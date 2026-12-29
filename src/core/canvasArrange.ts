import type { DirectoryLayout, LayoutItem } from './directoryLayout'
import { AREA, fitNote, freeColor, headOf, inside, newNoteId, noteBox, noteIdOf, ridersOf, sectionAround, sectionOf, shiftNote, sizeFor, textWidth, NOTE_LIMITS, type CanvasNote, type CanvasNotes } from './canvasNotes'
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
const headOfRow = (items: CanvasItem[]) => items[0]?.kind === 'dir' ? 96 : 56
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

/** Items that are laid out together, in rows of their own. With a title they get an area around them. */
export interface Block {
  items: CanvasItem[]
  section?: { id: string; text: string; color?: string; /** An area nobody has put anything in yet keeps its height. */ empty?: number }
  /** Free text that belongs here, above the items. */
  texts?: string[]
}
type SizeOf = (item: CanvasItem, room: number) => { w: number; h: number }

function rows(items: CanvasItem[], width: number, sizeOf: SizeOf, columns: number, tight: number) {
  const boxes = new Map<CanvasItem, Box>()
  let y = 0, last = 0, w = 0
  for (let start = 0; start < items.length;) {
    let x = 0, end = start
    const row: Box[] = []
    while (end < items.length && row.length < columns) {
      const size = sizeOf(items[end], width)
      if (row.length && x + size.w > width + 1e-6) break
      const box = { x, y, ...size }
      row.push(box); boxes.set(items[end], box)
      w = Math.max(w, x + size.w)
      x += size.w + GAP * tight; end++
    }
    const dirs = items.slice(start, end).some(i => i.kind === 'dir') || items[end]?.kind === 'dir'
    last = gapBelow(dirs) * tight
    y += Math.max(...row.map(b => b.h)) + last
    start = end
  }
  return { boxes, w, h: y - last, last }
}

interface Packed { boxes: Map<CanvasItem, Box>; areas: Map<Block, Box>; texts: Map<string, Box>; bottom: number }
/** From the top left corner down. Areas stand side by side where they fit and fill the width together. */
function pack(blocks: Block[], width: number, sizeOf: SizeOf, tight: number, title: number, notes: CanvasNotes, columns = Infinity): Packed {
  const out: Packed = { boxes: new Map(), areas: new Map(), texts: new Map(), bottom: 0 }
  const side = AREA.side * Math.max(.6, tight), head = headOf(title), foot = AREA.bottom * Math.max(.6, tight), between = 20 * Math.max(.5, tight)
  const inner = (block: Block, room: number) => {
    const texts: [string, Box][] = []
    let top = 0
    for (const id of block.texts ?? []) {
      const { width: w, height: h } = fitNote({ ...notes[id], width: Math.min(room, notes[id].width) })
      texts.push([id, { x: 0, y: top, w, h }])
      top += h + 10
    }
    const content = rows(block.items, room, sizeOf, columns, tight)
    return { texts, top, content, w: Math.max(content.w, ...texts.map(([, t]) => t.w)), h: block.items.length ? top + content.h : Math.max(0, top - 10), last: content.last }
  }
  const put = (part: ReturnType<typeof inner>, x: number, y: number) => {
    for (const [id, t] of part.texts) out.texts.set(id, { ...t, x: x + t.x, y: y + t.y })
    for (const [item, b] of part.content.boxes) out.boxes.set(item, { ...b, x: x + b.x, y: y + part.top + b.y })
  }
  let y = 0
  for (let i = 0; i < blocks.length;) {
    if (i) y += blocks[i].section && blocks[i - 1].section ? between : CLUSTER_GAP * tight
    if (!blocks[i].section) {
      const part = inner(blocks[i], width)
      put(part, 0, y)
      y += part.h + part.last
      i++
      continue
    }
    const shelf: { block: Block; part: ReturnType<typeof inner>; w: number }[] = []
    let used = 0
    for (; i < blocks.length && blocks[i].section; i++) {
      const part = inner(blocks[i], width - side * 2)
      const w = Math.min(width, side * 2 + Math.max(part.w, textWidth(blocks[i].section!.text, title), 150))
      if (shelf.length && used + between + w > width) break
      used += (shelf.length ? between : 0) + w
      shelf.push({ block: blocks[i], part, w })
    }
    const spare = (width - used) / shelf.length, h = head + foot + Math.max(...shelf.map(s => Math.max(s.part.h, s.block.section!.empty ?? 0)))
    let x = 0
    for (const { block, part, w } of shelf) {
      out.areas.set(block, { x, y, w: w + spare, h })
      put(part, x + side, y + head)
      x += w + spare + between
    }
    y += h
  }
  out.bottom = y - (blocks.at(-1)?.section || !blocks.at(-1)?.items.length ? 0 : gapBelow(blocks.at(-1)!.items.some(i => i.kind === 'dir')) * tight)
  return out
}

const topOf = (blocks: Block[]) => blocks[0]?.section || blocks[0]?.texts?.length ? PAD : headOfRow(blocks[0]?.items ?? [])
/** Lays a whole folder out in rows, one block of rows per cluster. Things are as large as the folder allows,
 * or keep their size with `keep`, and the folder grows around them. */
export function arrangeFolder(folder: CanvasFolder, blocks: Block[], columns?: number, keep = false): DirectoryLayout {
  const notes = folder.view.notes ?? {}, filled = blocks.filter(b => b.items.length || b.section || b.texts?.length)
  const frame = folder.root && !keep ? { x: 0, y: 0, w: 1000, h: 700 } : folder.frame
  const head = topOf(filled), width = Math.max(frame.w - PAD * 2, keep ? Math.max(0, ...folder.items.map(i => i.w)) + AREA.side * 2 : 0), room = frame.h - head - PAD, title = sizeFor(frame.w, 'section')
  const lay = (height: number) => pack(filled, width, (item, room) => {
    const ratio = item.w / item.h, w = keep ? item.w : Math.min(room, height * (item.kind === 'dir' ? 1.5 : 1) * ratio)
    return { w, h: w / ratio }
  }, keep ? 1 : Math.min(1, height / COMPACT), title, notes, columns)
  const fits = (height: number) => {
    const { boxes, bottom } = lay(height)
    if (bottom > room) return false
    // With a set number of columns the widest row decides the size.
    return !columns || filled.every(b => b.items.every((item, i) => i % columns === 0 || boxes.get(item)!.y === boxes.get(b.items[i - 1])!.y))
  }
  let height = SMALLEST
  if (!keep) {
    let low = 8, high = Math.max(SMALLEST, room)
    for (let i = 0; i < 24; i++) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle }
    height = Math.max(low, SMALLEST)
    if (columns) {
      const widest = (b: Block) => Math.max(0, ...Array.from({ length: Math.ceil(b.items.length / columns) }, (_, r) =>
        b.items.slice(r * columns, (r + 1) * columns).reduce((sum, i) => sum + i.w / i.h * (i.kind === 'dir' ? 1.5 : 1), 0)))
      height = Math.min(height, ...filled.map(b => (width - (b.section ? AREA.side * 2 : 0) - GAP * (columns - 1)) / Math.max(1e-6, widest(b))))
    }
  }
  const { boxes, areas, texts, bottom } = lay(height)
  const items = Object.assign(Object.create(null), folder.view.items) as Record<string, LayoutItem>
  const at = (b: Box) => ({ ...b, x: frame.x + PAD + b.x, y: frame.y + head + b.y })
  for (const [item, box] of boxes) items[item.name] = { ...toBox(folder, item, at(box)), z: 0 }
  const placed: CanvasNotes = {}
  // Remarks stay where they are on their picture.
  for (const [item, box] of boxes) for (const id of ridersOf(notes, item)) placed[id] = rideAlong(notes[id], item, at(box))
  for (const [id, b] of texts) { const to = at(b); placed[id] = { ...notes[id], x: to.x, y: to.y, width: to.w, height: to.h } }
  for (const [{ section }, b] of areas) {
    const to = at(b), { id, text, color } = section!
    placed[id] = { ...notes[id], kind: 'section', text, ...(color && { color }), size: title, x: to.x, y: to.y, width: to.w, height: to.h }
  }
  const { notes: _, ...view } = folder.view
  return { ...view, items, ...(Object.keys(placed).length && { notes: placed }), ...(folder.root && { canvas: keep
    ? { x: frame.x, y: frame.y, width: frame.w, height: Math.max(frame.h, head + bottom + PAD) } : { x: 0, y: 0, width: 1000, height: Math.max(700, head + bottom + PAD) } }) }
}
/** Letters shrink with their picture only as far as they can still be read. */
function rideAlong(note: CanvasNote, from: Box, to: Box): CanvasNote {
  const f = to.w / from.w
  return shiftNote(note, f, to.x - from.x * f, to.y - from.y * f)
}

export interface Named { items: string[]; title?: string }
/** What an agent named, followed by everything it left out, so nothing disappears under the arranged rows. Areas that are there stay together. */
export function blocksOf(folder: CanvasFolder, named: Named[], by: 'name' | 'time' | 'type' = 'name'): Block[] {
  const notes = folder.view.notes ?? {}, items = new Map(folder.items.map(i => [i.name, i])), used = new Set<string>()
  const home = new Map(folder.items.map(i => [i.name, sectionOf(notes, i)])), kept = new Set<string>()
  const titled = Object.keys(notes).filter(id => notes[id].kind === 'section'), colors: (string | undefined)[] = []
  const members = (id: string) => folder.items.filter(i => home.get(i.name) === id)
  const sectionFor = (title: string | undefined, block: CanvasItem[]) => {
    // The same title, or untitled but the very content of an area: it is that area, with the color somebody gave it.
    const first = home.get(block[0]?.name)
    const id = title ? titled.find(id => !kept.has(id) && notes[id].text === title) : first && !kept.has(first) && members(first).length === block.length && block.every(i => home.get(i.name) === first) ? first : undefined
    if (!id && !title) return
    if (id) kept.add(id)
    const color = id ? notes[id].color : freeColor(undefined, [...titled.filter(t => kept.has(t)).map(t => notes[t].color), ...colors])
    if (!id) colors.push(color)
    return { id: id ?? newNoteId(), text: title ?? notes[id!].text, ...(color && { color }) }
  }
  const blocks: Block[] = named.map(({ items: names, title }) => {
    const block = names.map(name => {
      const item = items.get(name)
      if (!item) throw Error(`「${name}」不在这个文件夹里`)
      if (used.has(name)) throw Error(`「${name}」重复出现`)
      used.add(name)
      return item
    })
    return { items: block, section: sectionFor(title, block) }
  })
  const rest = folder.items.filter(i => !used.has(i.name))
  if (by === 'time') rest.sort((a, b) => a.mtime - b.mtime)
  const group = (i: CanvasItem) => i.kind === 'dir' ? 0 : by !== 'type' ? 1 : { image: 1, video: 2, audio: 3, text: 4, doc: 5, code: 6, plugin: 7 }[i.type ?? 'doc']
  const reading = (a: string, b: string) => Math.abs(notes[a].y - notes[b].y) > Math.min(notes[a].height, notes[b].height) / 2 ? notes[a].y - notes[b].y : notes[a].x - notes[b].x
  for (const id of titled.filter(id => !kept.has(id)).sort(reading)) {
    const inside = rest.filter(i => home.get(i.name) === id), before = members(id).length
    // All of it has been sorted into something else.
    if (!inside.length && before) continue
    kept.add(id)
    blocks.push({ items: inside, section: { id, text: notes[id].text, color: notes[id].color, ...(!before && { empty: Math.min(160, Math.max(40, notes[id].height - headOf(notes[id].size) - AREA.bottom)) }) } })
  }
  const loose = rest.filter(i => { const id = home.get(i.name); return !id || !kept.has(id) })
  for (const kind of [...new Set(loose.map(group))].sort((a, b) => a - b)) blocks.push({ items: loose.filter(i => group(i) === kind) })
  // Free text goes where its area or the nearest item goes. What stands alone stays at the top.
  const riding = new Set(folder.items.flatMap(i => ridersOf(notes, i))), alone: string[] = []
  for (const [id, note] of Object.entries(notes).filter(([id, n]) => n.kind === 'text' && !riding.has(id)).sort((a, b) => a[1].y - b[1].y)) {
    const box = noteBox(note), area = sectionOf(notes, box), near = folder.items.map(i => ({ i, d: distance(i, box) })).sort((a, b) => a.d - b.d)[0]
    const block = (area && blocks.find(b => b.section?.id === area)) ?? (near && near.d < 60 ? blocks.find(b => b.items.includes(near.i)) : undefined)
    if (block) (block.texts ??= []).push(id); else alone.push(id)
  }
  return [...(alone.length ? [{ items: [], texts: alone }] : []), ...blocks]
}
const distance = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h))
/** Titles of areas that are no longer there after a change. */
export const lostSections = (before: DirectoryLayout, after: DirectoryLayout) =>
  Object.entries(before.notes ?? {}).flatMap(([id, n]) => n.kind === 'section' && !after.notes?.[id] ? [n.text] : [])

export interface Placement { x?: number; y?: number; beside?: string; side?: Side; width?: number }
const missing = (name: string): never => { throw Error(noteIdOf(name) ? `没有标注「${name}」，请重新查看` : `「${name}」不在这个文件夹里`) }
const noteOf = (folder: CanvasFolder, name: string) => { const id = noteIdOf(name); return id !== undefined && folder.view.notes && Object.hasOwn(folder.view.notes, id) ? { id, note: folder.view.notes[id] } : undefined }
/** Next to an item, an area or a text, which are named the same way. */
function besideOf(folder: CanvasFolder, beside: string, side: Side = 'right', size: { w: number; h: number }, folders: boolean, caption = gapBelow(folders)) {
  const item = folder.items.find(i => i.name === beside), near: Box = item ?? noteBox((noteOf(folder, beside) ?? missing(beside)).note)
  const gap = item?.kind === 'dir' ? gapBelow(true) : caption
  return {
    x: side === 'right' ? near.x + near.w + GAP : side === 'left' ? near.x - GAP - size.w : near.x,
    y: side === 'below' ? near.y + near.h + gap : side === 'above' ? near.y - gap - size.h : near.y,
  }
}
/** Moves some items or notes together. They keep their arrangement among themselves, and everything else stays.
 * An area takes along what is inside, and remarks stay on their picture. */
export function placeItems(folder: CanvasFolder, names: string[], to: Placement): DirectoryLayout {
  const notes = folder.view.notes ?? {}, moving = new Set<CanvasItem>(), ids = new Set<string>(), named: Box[] = []
  for (const name of names) {
    const item = folder.items.find(i => i.name === name), found = item ? undefined : noteOf(folder, name) ?? missing(name)
    named.push(item ?? noteBox(found!.note))
    if (item) moving.add(item)
    else {
      ids.add(found!.id)
      if (found!.note.kind === 'section') {
        for (const i of folder.items) if (inside(found!.note, i)) moving.add(i)
        for (const [id, n] of Object.entries(notes)) if (id !== found!.id && inside(found!.note, noteBox(n))) ids.add(id)
      }
    }
  }
  for (const item of moving) for (const id of ridersOf(notes, item)) ids.add(id)
  const from = bounds(named), f = to.width ? to.width / from.w : 1
  const size = { w: from.w * f, h: from.h * f }
  let x = to.x ?? from.x, y = to.y ?? from.y
  if (to.beside) {
    if (names.includes(to.beside)) throw Error('不能放在自己旁边')
    ;({ x, y } = besideOf(folder, to.beside, to.side, size, [...moving].some(i => i.kind === 'dir')))
  }
  const items = Object.assign(Object.create(null), folder.view.items) as Record<string, LayoutItem>
  let z = Math.max(0, ...Object.values(folder.view.items).map(i => i.z ?? 0))
  for (const item of moving) items[item.name] = { ...toBox(folder, item, { x: x + (item.x - from.x) * f, y: y + (item.y - from.y) * f, w: item.w * f }), z: ++z }
  const placed = { ...notes }
  for (const id of ids) placed[id] = shiftNote(notes[id], f, x - from.x * f, y - from.y * f)
  return { ...folder.view, items, ...(ids.size && { notes: placed }) }
}

export interface Words { note?: string; text?: string; color?: string; size?: number; width?: number; x?: number; y?: number; beside?: string; side?: Side }
const wordsOf = (text: string | undefined, limit: number) => {
  const value = text?.replace(/\r\n?/g, '\n').trim()
  if (value !== undefined && (!value || value.length > limit)) throw Error(value ? `文字超过 ${limit} 字` : '文字是空的。要删除请用 erase')
  return value
}
/** An area with a title around some items, or a change to one that is there. */
export function writeSection(folder: CanvasFolder, words: Words, names: string[] = []): { next: DirectoryLayout; id: string } {
  const old = words.note === undefined ? undefined : noteOf(folder, words.note) ?? missing(words.note)
  if (old && old.note.kind !== 'section') throw Error('这是一段文字，请用 text 修改')
  const text = wordsOf(words.text?.replace(/\s*\n\s*/g, ' '), NOTE_LIMITS.title) ?? old?.note.text
  if (!text) throw Error('分区需要标题 text')
  if (!old && !names.length) throw Error('分区需要 items，指出包括哪些内容')
  const size = words.size ?? old?.note.size ?? sizeFor(folder.root ? 1000 : folder.frame.w, 'section')
  const box = names.length ? sectionAround(names.map(name => folder.items.find(i => i.name === name) ?? missing(name)), size) : {}
  const id = old?.id ?? newNoteId(), note = { ...old?.note, kind: 'section', text, size, color: words.color ?? old?.note.color ?? freeColor(folder.view.notes), ...box } as CanvasNote
  return { id, next: { ...folder.view, notes: { ...folder.view.notes, [id]: note } } }
}
/** Free text, new or changed. */
export function writeText(folder: CanvasFolder, words: Words): { next: DirectoryLayout; id: string } {
  const old = words.note === undefined ? undefined : noteOf(folder, words.note) ?? missing(words.note)
  if (old && old.note.kind !== 'text') throw Error('这是分区标题，请用 section 修改')
  const text = wordsOf(words.text, NOTE_LIMITS.text) ?? old?.note.text
  if (!text) throw Error('需要 text')
  const wide = words.width ?? (old?.note.auto ? undefined : old?.note.width)
  const note = fitNote({ ...old?.note, x: old?.note.x ?? 0, y: old?.note.y ?? 0, height: 1, auto: undefined, kind: 'text', text, size: words.size ?? old?.note.size ?? sizeFor(folder.root ? 1000 : folder.frame.w, 'text'),
    ...(words.color && { color: words.color }), ...(wide ? { width: wide } : { width: 1, auto: true as const }) })
  if (words.beside) Object.assign(note, besideOf(folder, words.beside, words.side, { w: note.width, h: note.height }, false, 30))
  else if (words.x !== undefined || words.y !== undefined) Object.assign(note, { x: words.x ?? old?.note.x ?? 0, y: words.y ?? old?.note.y ?? 0 })
  else if (!old) {
    // Above everything that is there.
    const all = [...folder.items, ...Object.values(folder.view.notes ?? {}).map(noteBox)], top = all.length ? bounds(all) : { x: PAD, y: 56 + note.height + 12 }
    Object.assign(note, { x: top.x, y: top.y - note.height - 12 })
  }
  const id = old?.id ?? newNoteId(), notes = { ...folder.view.notes, [id]: note }
  // A caption under something in an area belongs in there. The area makes room if nothing is in the way.
  const near = words.beside && folder.items.find(i => i.name === words.beside), home = near && sectionOf(notes, near)
  if (home) {
    const area = noteBox(notes[home]), around = bounds([area, { x: note.x - 12, y: note.y - 12, w: note.width + 24, h: note.height + 24 }])
    const others = [...folder.items.filter(i => !inside(notes[home], i)), ...Object.entries(notes).filter(([other, n]) => other !== id && !inside(notes[home], noteBox(n))).map(([, n]) => noteBox(n))]
    if (!others.some(b => shared(b, around) > shared(b, area) + 1)) notes[home] = { ...notes[home], x: around.x, y: around.y, width: around.w, height: around.h }
  }
  return { id, next: { ...folder.view, notes } }
}
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
export function eraseNotes(folder: CanvasFolder, names: string[]): DirectoryLayout {
  const notes = { ...folder.view.notes }
  for (const name of names) delete notes[(noteOf(folder, name) ?? missing(name)).id]
  return { ...folder.view, notes: Object.keys(notes).length ? notes : undefined }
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
