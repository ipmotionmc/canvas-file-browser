import type { CanvasNote } from './canvasNotes'
import { emptyLayout, type DirectoryLayout, type GroupLayout, type LayoutItem } from './directoryLayout'

/** Where one entry of a layout document lives: an item, a note, a month group, an item inside one, or the frame itself. */
export type LayoutKey = ['items', string] | ['notes', string] | ['groups', string] | ['groups', string, string] | ['canvas']
type Place = LayoutItem | CanvasNote | NonNullable<DirectoryLayout['canvas']>
export interface LayoutEdit { at: LayoutKey; before: Place | null; after: Place | null }
/** What one person or agent changed. Several of them can change one folder without undoing each other,
 * because a patch only names the entries that were touched. */
export type LayoutPatch = LayoutEdit[]

const own = <T,>(record: Record<string, T> | undefined, key: string): T | null => record && Object.hasOwn(record, key) ? record[key] : null
const copy = <T,>(record: Record<string, T> | undefined) => Object.assign(Object.create(null), record) as Record<string, T>
const frameOf = ({ items: _, ...frame }: GroupLayout): LayoutItem => frame as LayoutItem

function* entries(layout: DirectoryLayout | null): Generator<[LayoutKey, Place]> {
  if (!layout) return
  if (layout.canvas) yield [['canvas'], layout.canvas]
  for (const [name, item] of Object.entries(layout.items)) yield [['items', name], item]
  for (const [id, note] of Object.entries(layout.notes ?? {})) yield [['notes', id], note]
  for (const [group, value] of Object.entries(layout.grouping?.groups ?? {})) {
    yield [['groups', group], frameOf(value)]
    for (const [name, item] of Object.entries(value.items ?? {})) yield [['groups', group, name], item]
  }
}
function find(layout: DirectoryLayout | null, [kind, name, inner]: LayoutKey): Place | null {
  if (!layout) return null
  if (kind === 'canvas') return layout.canvas ?? null
  if (kind === 'items') return own(layout.items, name!)
  if (kind === 'notes') return own(layout.notes, name!)
  const group = own(layout.grouping?.groups, name!)
  return inner === undefined ? group && frameOf(group) : own(group?.items, inner)
}

/** Written files omit defaults that the canvas spells out, so compare what they mean. */
function geometry(place: Place) {
  const p = place as LayoutItem
  return [p.x ?? 0, p.y ?? 0, p.width, p.height, p.scale ?? p.width / 1000, p.originX ?? 0, p.originY ?? 0, p.z ?? 0]
}
const isNote = (p: Place): p is CanvasNote => 'kind' in p
const changedFields = (a: Place, b: Place) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => {
  const x = (a as Record<string, unknown>)[key], y = (b as Record<string, unknown>)[key]
  return typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) >= 1e-6 : JSON.stringify(x) !== JSON.stringify(y)
})
/** One may write a note while another moves it: only the fields that were changed are taken over. */
function mergeNote(now: Place | null, before: Place | null, after: Place): Place {
  if (!now || !before) return after
  const next: Record<string, unknown> = { ...now }
  for (const key of changedFields(before, after)) {
    const value = (after as Record<string, unknown>)[key]
    if (value === undefined) delete next[key]; else next[key] = value
  }
  return next as unknown as CanvasNote
}
export function samePlace(a: Place | null, b: Place | null) {
  if (!a || !b) return a === b
  if (isNote(a) || isNote(b)) return changedFields(a, b).length === 0
  const x = geometry(a), y = geometry(b)
  return x.every((value, i) => Math.abs(value - y[i]) < 1e-6)
}

export function diffLayout(before: DirectoryLayout | null, after: DirectoryLayout | null): LayoutPatch {
  const patch: LayoutPatch = []
  for (const [at, value] of entries(after)) {
    const old = find(before, at)
    if (!samePlace(old, value)) patch.push({ at, before: old, after: value })
  }
  for (const [at, value] of entries(before)) if (!find(after, at)) patch.push({ at, before: value, after: null })
  return patch
}

export const invertPatch = (patch: LayoutPatch): LayoutPatch => patch.map(({ at, before, after }) => ({ at, before: after, after: before }))

/** Puts a change onto whatever the folder looks like now. Entries that somebody removed since stay removed.
 * `guard` is for undoing: an entry that was changed again afterwards keeps the later change. */
export function applyPatch(current: DirectoryLayout | null, patch: LayoutPatch, guard = false) {
  const base = current ?? emptyLayout()
  const document: DirectoryLayout = { ...base, items: copy(base.items) }
  if (base.notes) document.notes = copy(base.notes)
  if (base.grouping) document.grouping = { ...base.grouping, groups: copy(base.grouping.groups) }
  let applied = 0, skipped = 0
  for (const { at, before, after } of patch) {
    const now = find(document, at)
    const gone = !!current && !!before && !now && at[0] !== 'canvas'
    if (gone || (guard && !samePlace(now, before)) || (at[0] === 'groups' && !own(document.grouping?.groups, at[1]))) { skipped++; continue }
    const next = after && (at[0] === 'notes' ? mergeNote(now, before, after) : { ...now, ...after })
    if (at[0] === 'canvas') { if (next) document.canvas = next; else delete document.canvas }
    else if (at[0] === 'notes') {
      document.notes ??= copy<CanvasNote>(undefined)
      if (next) document.notes[at[1]] = next as CanvasNote; else delete document.notes[at[1]]
      if (!Object.keys(document.notes).length) delete document.notes
    }
    else if (at[0] === 'items') { if (next) document.items[at[1]] = next as LayoutItem; else delete document.items[at[1]] }
    else {
      const groups = document.grouping!.groups, group = groups[at[1]]
      if (at[2] === undefined) { if (next) groups[at[1]] = { ...group, ...next } as GroupLayout; else delete groups[at[1]] }
      else {
        const items = copy(group.items)
        if (next) items[at[2]] = next as LayoutItem; else delete items[at[2]]
        groups[at[1]] = { ...group, items }
      }
    }
    applied++
  }
  return { document, applied, skipped }
}

/** A patch that came from outside, such as another window. The resulting document is validated as a whole. */
export function isPatch(value: unknown): value is LayoutPatch {
  return Array.isArray(value) && value.length <= 20000 && value.every(edit => edit && Array.isArray(edit.at) && edit.at.length >= 1 && edit.at.length <= 3 &&
    edit.at.every((key: unknown) => typeof key === 'string') && ['items', 'notes', 'groups', 'canvas'].includes(edit.at[0]) && (edit.at[0] === 'canvas' || edit.at.length > 1) &&
    [edit.before, edit.after].every(place => place === null || (typeof place === 'object' && !Array.isArray(place))))
}

/** A folder that is made again has a new identity. See replaceLayoutId. */
export const replacePatchId = (patch: LayoutPatch, oldId: string, id: string): LayoutPatch => {
  const place = <T extends Place | null>(p: T): T => p && (p as LayoutItem).id === oldId ? { ...p, id } : p
  return patch.map(edit => ({ ...edit, before: place(edit.before), after: place(edit.after) }))
}
