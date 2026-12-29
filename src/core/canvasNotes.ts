/** Words on the canvas: the title of an area with a frame around it, or free text. They live in a folder's layout, not in files. */
export interface CanvasNote {
  kind: 'section' | 'text'
  text: string
  /** In the folder's own units, like items. */
  x: number; y: number; width: number; height: number
  /** Height of the letters in the same units. */
  size: number
  /** One of NOTE_COLORS. Free text without one has no background. */
  color?: string
  /** The width follows the text until somebody sets one. */
  auto?: true
  [key: string]: unknown
}
export type CanvasNotes = Record<string, CanvasNote>
interface Box { x: number; y: number; w: number; h: number }

export const NOTE_COLORS = ['blue', 'green', 'yellow', 'purple', 'red', 'gray'] as const
export type NoteColor = typeof NOTE_COLORS[number]
export const NOTE_LIMITS = { count: 400, text: 2000, title: 120 }

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const number = (v: unknown, min: number, max = 1e8) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
/** Throws when a layout has notes that cannot be drawn. An unknown color is drawn as gray. */
export function checkNotes(value: unknown) {
  if (value === undefined) return
  if (!object(value) || Object.keys(value).length > NOTE_LIMITS.count) throw new Error('画布文字无效，或超过 ' + NOTE_LIMITS.count + ' 条。')
  for (const [id, note] of Object.entries(value)) {
    if (!/^[\w-]{1,64}$/.test(id) || !object(note) || (note.kind !== 'section' && note.kind !== 'text') || typeof note.text !== 'string' || note.text.length > NOTE_LIMITS.text ||
      !number(note.x, -1e8) || !number(note.y, -1e8) || !number(note.width, 1) || !number(note.height, 1) || !number(note.size, .1, 1e5) ||
      (note.color !== undefined && typeof note.color !== 'string')) throw new Error('画布文字的内容、坐标或尺寸无效。')
  }
}
export const newNoteId = () => 'n' + Math.random().toString(36).slice(2, 9).padEnd(7, '0')
/** How a note is named where files are named by their path. No file of a project is looked for under it. */
export const noteName = (id: string) => '#' + id
export const noteIdOf = (name: string) => /^#([\w-]{1,64})$/.exec(name)?.[1]

export const noteBox = (n: CanvasNote): Box => ({ x: n.x, y: n.y, w: n.width, h: n.height })
const holds = (area: Box, b: Box) => { const x = b.x + b.w / 2, y = b.y + b.h / 2; return x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h }

// ---------- Lines ----------

export const LINE = 1.4, INSET = { x: .6, y: .4 }
/** Widths in parts of the letter height. The main process has no font to measure with, and every window has to break lines in the same places. */
const widthOf = (c: string) => /[ijlI.,:;'|!()[\]]/.test(c) ? .31 : c === ' ' ? .3 : /[mwMW@%]/.test(c) ? .92 : /[A-Z]/.test(c) ? .7 : c.charCodeAt(0) < 0x250 ? .6 : 1
export const textWidth = (text: string, size: number) => [...text].reduce((sum, c) => sum + widthOf(c), 0) * size

/** A line does not start with a comma or end with an opening bracket. */
const CLOSING = /^[，。、；：？！”’）》】」』…,.;:?!)\]]/, OPENING = /[“‘（《【「『([]$/
export function noteLines({ text, width, size }: Pick<CanvasNote, 'text' | 'width' | 'size'>): string[] {
  const room = width / size - INSET.x * 2 + 1e-6, lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = '', used = 0
    // Words stay whole, every other character may end a line.
    for (const part of paragraph.match(/[!-ɏ]+|./gu) ?? []) {
      const w = textWidth(part, 1)
      if (used + w <= room) { line += part; used += w; continue }
      if (line.trim()) {
        const chars = [...line.trimEnd()]
        let keep = chars.length
        if (CLOSING.test(part)) while (keep > 1 && keep > chars.length - 3 && CLOSING.test(chars[keep - 1])) keep--
        if (CLOSING.test(part) && keep > 1) keep--
        while (keep > 1 && OPENING.test(chars[keep - 1])) keep--
        const carried = chars.slice(keep).join('')
        lines.push(chars.slice(0, keep).join('').trimEnd())
        line = carried.trimStart(); used = textWidth(line, 1)
        if (used + w <= room) { line += part; used += w; continue }
      }
      if (part === ' ') continue
      for (const c of part) {
        const one = widthOf(c)
        if (used + one > room && line) { lines.push(line); line = ''; used = 0 }
        line += c; used += one
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}
/** The box of free text follows from its words, its letters and, once set, its width. */
export function fitNote(note: CanvasNote, widest = note.size * 22): CanvasNote {
  if (note.kind === 'section') return note
  const natural = Math.max(...note.text.split('\n').map(l => textWidth(l, note.size))) + INSET.x * 2 * note.size
  const width = note.auto ? Math.max(note.size * 2, Math.min(widest, natural)) : Math.max(note.size * 2, note.width)
  return { ...note, width, height: noteLines({ ...note, width }).length * LINE * note.size + INSET.y * 2 * note.size }
}

// ---------- Areas ----------

/** Room for the title at the top of an area. */
export const headOf = (size: number) => size * 2.2
export const AREA = { side: 18, bottom: 44 }
export const sectionAround = (boxes: Box[], size: number) => {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  const right = Math.max(...boxes.map(b => b.x + b.w)), bottom = Math.max(...boxes.map(b => b.y + b.h))
  return { x: x - AREA.side, y: y - headOf(size), width: right - x + AREA.side * 2, height: bottom - y + headOf(size) + AREA.bottom }
}
/** What is inside an area moves with it. Where areas lie in each other, the smallest one counts. */
export function sectionOf(notes: CanvasNotes | undefined, box: Box, except?: string): string | undefined {
  let found: string | undefined, least = Infinity
  for (const [id, n] of Object.entries(notes ?? {})) {
    const area = n.width * n.height
    if (n.kind === 'section' && id !== except && area < least && area > box.w * box.h * .5 && holds(noteBox(n), box)) { found = id; least = area }
  }
  return found
}
export const inside = (section: CanvasNote, box: Box) => holds(noteBox(section), box)

/** Text written on something, such as a remark on a picture, belongs to it. */
export function ridersOf(notes: CanvasNotes | undefined, item: Box): string[] {
  return Object.entries(notes ?? {}).flatMap(([id, n]) => n.kind === 'text' && holds(item, noteBox(n)) && n.width <= item.w * 1.5 ? [id] : [])
}
/** What goes along when things leave for another folder: remarks on them, and areas that would be left empty. */
export function leavingWith(notes: CanvasNotes | undefined, gone: Box[], left: Box[]): string[] {
  const ids = new Set(gone.flatMap(b => ridersOf(notes, b)))
  for (const [id, n] of Object.entries(notes ?? {})) if (n.kind === 'section' && gone.some(b => inside(n, b)) && !left.some(b => inside(n, b))) {
    ids.add(id)
    for (const [other, t] of Object.entries(notes!)) if (t.kind === 'text' && inside(n, noteBox(t))) ids.add(other)
  }
  return [...ids]
}
/** Moves and scales a note, letters included. */
export const shiftNote = (n: CanvasNote, f: number, dx: number, dy: number): CanvasNote =>
  ({ ...n, x: n.x * f + dx, y: n.y * f + dy, width: n.width * f, height: n.height * f, size: n.size * f })
/** Splits off the notes with these ids. Neither part is written when it is empty. */
export function splitNotes(notes: CanvasNotes | undefined, ids: string[]): [stay: CanvasNotes | undefined, go: CanvasNotes | undefined] {
  const go = new Set(ids), part = (wanted: boolean) => {
    const rows = Object.entries(notes ?? {}).filter(([id]) => go.has(id) === wanted)
    return rows.length ? Object.fromEntries(rows) : undefined
  }
  return [part(false), part(true)]
}
/** Areas next to each other are easier to tell apart in different colors. */
export function freeColor(notes: CanvasNotes | undefined, more: (string | undefined)[] = []): NoteColor {
  const used = [...Object.values(notes ?? {}).flatMap(n => n.kind === 'section' ? [n.color] : []), ...more]
  const count = (c: string) => used.filter(u => u === c).length
  return NOTE_COLORS.slice(0, 5).reduce((best, c) => count(c) < count(best) ? c : best)
}
/** Letters that suit a folder of this width. */
export const sizeFor = (width: number, kind: CanvasNote['kind']) => Math.max(9, Math.min(34, width * (kind === 'section' ? .02 : .016)))
