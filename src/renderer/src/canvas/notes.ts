import { defaultBoard } from '@core/skins'
import { fitNote, headOf, inside, INSET, LINE, newNoteId, noteLines, ridersOf, type CanvasNote, type CanvasNotes } from '@core/canvasNotes'
import type { MediaRect } from './mediaGeometry'
import type { Node } from './engine'
import { frameBox, type Geometry, type ResizeEdge, type SpatialNode } from './spatialLayout'

/** Words on the canvas while they are shown. They take part in dragging and saving like items, but are no files. */
export class NoteNode implements SpatialNode {
  pos: { x: number; y: number }
  s = 1; width: number; height: number
  originX = 0; originY = 0; z = 0
  readonly children = null
  readonly entry = null
  readonly isNote = true
  readonly name = ''
  get depth() { return this.parent.depth + 1 }
  /** When it came to be seen, to fade in. */
  bornAt = -Infinity
  /** Being written for the first time and not saved. */
  draft = false
  /** Without what is being typed. */
  saved: CanvasNote
  constructor(readonly id: string, public parent: Node, public note: CanvasNote) {
    this.saved = note
    this.pos = { x: note.x, y: note.y }; this.width = note.width; this.height = note.height
  }
  static fresh(parent: Node, note: CanvasNote) { const n = new NoteNode(newNoteId(), parent, note); n.draft = true; return n }
  get section() { return this.note.kind === 'section' }
  /** As it is saved, with the place it has been dragged to. */
  value(at?: Geometry): CanvasNote {
    const box = at ?? { x: this.pos.x, y: this.pos.y, width: this.width * this.s, height: this.height * this.s }
    return { ...this.note, x: box.x, y: box.y, width: box.width, height: box.height }
  }
  set(note: CanvasNote) {
    this.note = note
    this.pos = { x: note.x, y: note.y }; this.s = 1; this.width = note.width; this.height = note.height
  }
}
export const isNote = (n: unknown): n is NoteNode => n instanceof NoteNode

/** Keeps the nodes of notes that are still there, so that a selection survives a refresh. */
export function noteNodes(dir: Node, notes: CanvasNotes | undefined, now: number): NoteNode[] | undefined {
  const old = new Map(dir.notes?.map(n => [n.id, n]))
  const nodes = Object.entries(notes ?? {}).map(([id, note]) => {
    const known = old.get(id)
    if (known) { known.set(note); known.saved = note; known.draft = false; return known }
    const node = new NoteNode(id, dir, note)
    if (dir.notes || dir.state === 'loaded') node.bornAt = now
    return node
  })
  for (const n of old.values()) if (n.draft) nodes.push(n)
  return nodes.length ? nodes : undefined
}
export const notesOf = (nodes: readonly NoteNode[] | undefined, positions?: Map<SpatialNode, Geometry>): CanvasNotes | undefined => {
  const saved = nodes?.filter(n => !n.draft)
  return saved?.length ? Object.fromEntries(saved.map(n => [n.id, n.value(positions?.get(n))])) : undefined
}

const boxOf = (n: SpatialNode): MediaRect => { const b = frameBox(n); return { x: b.x, y: b.y, w: b.width, h: b.height } }
/** What moves along when these are dragged: everything in an area, and the remarks on a picture. */
export function companions(moving: readonly (Node | NoteNode)[]): (Node | NoteNode)[] {
  const dir = moving[0]?.parent, own = new Set<Node | NoteNode>(moving), found = new Set<Node | NoteNode>()
  if (!dir?.notes) return []
  const saved = notesOf(dir.notes), add = (n: Node | NoteNode) => { if (!own.has(n)) found.add(n) }
  for (const area of moving) if (isNote(area) && area.section) {
    for (const n of [...dir.children ?? [], ...dir.notes]) if (n !== area && inside(area.value(), boxOf(n))) add(n)
  }
  for (const item of [...moving, ...found]) if (!isNote(item)) {
    const ids = new Set(ridersOf(saved, boxOf(item)))
    for (const n of dir.notes) if (ids.has(n.id)) add(n)
  }
  return [...found]
}

/** An area is sized freely. Text keeps its letters: a side sets where lines break. */
export function resizeNote(n: NoteNode, edge: ResizeEdge, dx: number, dy: number) {
  const start = n.value(), next = { ...start }
  const least = n.section ? { w: start.size * 5, h: headOf(start.size) + start.size * 2 } : { w: start.size * 3, h: 0 }
  if (edge.includes('e')) next.width = Math.max(least.w, start.width + dx)
  if (edge.includes('w')) { next.width = Math.max(least.w, start.width - dx); next.x = start.x + start.width - next.width }
  if (n.section) {
    if (edge.includes('s')) next.height = Math.max(least.h, start.height + dy)
    if (edge.includes('n')) { next.height = Math.max(least.h, start.height - dy); next.y = start.y + start.height - next.height }
  }
  const { auto: _, ...fixed } = next
  const fitted = n.section ? next : fitNote(fixed)
  n.pos = { x: fitted.x, y: fitted.y }; n.width = fitted.width; n.height = fitted.height
}

// ---------- Drawing ----------

const INK: Record<string, [light: string, dark: string]> = {
  blue: ['#2b69b8', '#86b5f2'], green: ['#23794f', '#7bcb9f'], yellow: ['#96660c', '#e3ba62'],
  purple: ['#7350b0', '#bba1ee'], red: ['#b8453a', '#f09586'], gray: ['#5a6675', '#aeb8c5'],
}
/** For choosing: clearer than the ink, which has to be readable. */
export const NOTE_DOTS: Record<string, string> = { blue: '#4688df', green: '#38a470', yellow: '#e6ad2e', purple: '#9270d8', red: '#e0604f', gray: '#808c9b' }
export const noteInk = (color: string | undefined, dark: boolean) => (INK[color ?? 'gray'] ?? INK.gray)[dark ? 1 : 0]

/** Titles stay readable when the canvas is zoomed out, as names on a map do. */
export function titleSize(size: number, w: number) { return Math.max(size, Math.min(13, w / 7)) }
export interface NoteHit { node: NoteNode; box: MediaRect; /** Where it is taken hold of. */ grip: MediaRect; /** How many other things were drawn before it. */ order: number }

export function paintSectionFrame(ctx: CanvasRenderingContext2D, { x, y, w, h }: MediaRect, color: string | undefined, colors = defaultBoard, active = false) {
  const ink = noteInk(color, colors.dark), tint = NOTE_DOTS[color ?? 'gray'] ?? NOTE_DOTS.gray
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(14, w * .04, h * .08))
  ctx.fillStyle = tint + (colors.dark ? '24' : '17')
  ctx.fill()
  if (Math.min(w, h) < 12) return
  ctx.lineWidth = active ? 1.75 : 1
  ctx.strokeStyle = active ? colors.focus : ink + (colors.dark ? '55' : '42')
  ctx.stroke()
}

/** Returns the title's place on screen, which is what the area is dragged by. */
export function paintSection(ctx: CanvasRenderingContext2D, node: NoteNode, box: MediaRect, z: number, font: string, fit: (text: string, w: number) => string,
  colors = defaultBoard, state: { active: boolean; hovered: boolean; editing: boolean }): MediaRect {
  const { note } = node
  paintSectionFrame(ctx, box, note.color, colors, state.active)
  const band = headOf(note.size) * z, px = titleSize(note.size * z, box.w), pad = Math.min(16 * z, 16, box.w * .06) + 2
  if (box.w < 44 || px < 7) return { x: box.x, y: box.y, w: box.w, h: Math.min(box.h, Math.max(8, band)) }
  // Larger letters than the band holds grow upwards, out of the frame, instead of over the pictures.
  const middle = Math.min(box.y + band * .54, box.y + band - px * .62 - 2)
  ctx.font = `600 ${px}px ${font}`
  const text = fit(note.text, box.w - pad * 2), w = ctx.measureText(text).width
  const grip = { x: box.x, y: Math.min(box.y, middle - px * .75), w: box.w, h: 0 }
  grip.h = Math.max(box.y + band, middle + px * .75) - grip.y
  if (state.editing) return grip
  if (state.hovered && !state.active) {
    ctx.beginPath()
    ctx.roundRect(box.x + pad - 6, middle - px * .78, w + 12, px * 1.56, Math.min(7, px * .4))
    ctx.fillStyle = noteInk(note.color, colors.dark) + '1c'
    ctx.fill()
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  ctx.fillStyle = noteInk(note.color, colors.dark)
  ctx.fillText(text, box.x + pad, middle)
  return grip
}

export function paintText(ctx: CanvasRenderingContext2D, node: NoteNode, box: MediaRect, z: number, font: string, colors = defaultBoard,
  state: { active: boolean; hovered: boolean; editing: boolean; /** On a picture, where plain letters would be lost. */ over: boolean }) {
  const { note } = node, px = note.size * z, ink = note.color && noteInk(note.color, colors.dark), radius = Math.min(10, px * .5)
  const back = !!ink || state.over || state.editing
  if (back) {
    ctx.save()
    if (px > 6) { ctx.shadowColor = colors.dark ? '#00000066' : '#1b2a3a26'; ctx.shadowBlur = Math.min(10, px * .5); ctx.shadowOffsetY = Math.min(3, px * .12) }
    ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, radius)
    ctx.fillStyle = colors.paper; ctx.fill()
    ctx.restore()
    if (ink) { ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, radius); ctx.fillStyle = (NOTE_DOTS[note.color!] ?? NOTE_DOTS.gray) + (colors.dark ? '4a' : '40'); ctx.fill() }
  }
  if (state.active || state.hovered) {
    ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, radius)
    ctx.lineWidth = state.active ? 1.5 : 1
    ctx.strokeStyle = state.active ? colors.focus : colors.focus + '66'
    ctx.stroke()
  }
  if (state.editing) return
  const lines = noteLines({ text: note.text, size: note.size, width: node.width * node.s }), left = box.x + INSET.x * px, top = box.y + INSET.y * px, step = LINE * px
  ctx.fillStyle = back ? colors.text : colors.title
  if (px < 4) {
    // Too small to read: only where the words are.
    if (px < 1.2) return
    ctx.save(); ctx.globalAlpha *= .35
    for (const [i, line] of lines.entries()) if (line) ctx.fillRect(left, top + (i + .3) * step, Math.max(2, Math.min(1, [...line].length * note.size / node.width) * (box.w - INSET.x * 2 * px)), Math.max(1, px * .4))
    ctx.restore()
    return
  }
  ctx.font = `500 ${px}px ${font}`
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  for (const [i, line] of lines.entries()) ctx.fillText(line, left, top + (i + .5) * step)
}
