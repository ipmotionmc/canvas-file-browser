import { checkNotes, type CanvasNotes } from './canvasNotes'

/** Portable, directory-relative layout contract shared by the filesystem and canvas. */
export const LAYOUT_FORMAT = 'canvas-file-browser/layout'
export const LAYOUT_FILE = 'layout.json'
export interface LayoutItem {
  x: number; y: number; width: number; height: number
  /** Uniform content scale. Resizing a folder changes its frame, not this scale. */
  scale?: number
  /** Frame origin in child-local coordinates; children keep their positions on four-way growth. */
  originX?: number; originY?: number
  /** Higher layers are drawn and hit-tested above lower layers. */
  z?: number
  /** Local identity hint for renames; names remain the portable primary key. */
  id?: string
  [key: string]: unknown
}
export interface DirectoryLayout {
  format: typeof LAYOUT_FORMAT
  version: 1
  canvas?: { x?: number; y?: number; width: number; height: number }
  items: Record<string, LayoutItem>
  /** Titles of areas and free text, by id. Older versions keep them without showing them. */
  notes?: CanvasNotes
  /** View-only month buckets; names are labels, never filesystem paths. */
  grouping?: { mode: 'month'; groups: Record<string, GroupLayout>; [key: string]: unknown }
  [key: string]: unknown
}
/** Recreating a folder changes its physical identity. Keep history snapshots
 * immutable since the current layout can share their item objects. */
export function replaceLayoutId<T extends DirectoryLayout | null>(layout: T, oldId: string, id: string): T {
  if (!layout || id === oldId) return layout
  let items: DirectoryLayout['items'] | undefined
  for (const [name, item] of Object.entries(layout.items)) {
    if (item.id !== oldId) continue
    items ??= Object.assign(Object.create(null), layout.items) as DirectoryLayout['items']
    items[name] = { ...item, id }
  }
  return items ? { ...layout, items } as T : layout
}

export interface GroupLayout extends LayoutItem { items?: Record<string, LayoutItem> }
export interface LayoutSnapshot {
  document: DirectoryLayout | null
  revision: string | null
  error?: string
}
/** A null document restores a previously absent layout. Only accepted for a known revision. */
export type LayoutWrite =
  | { path: string; expectedRevision: string | null; document: DirectoryLayout
      /** Only what this change touched. When somebody else saved in the meantime, it is applied to their version. */
      patch?: import('./layoutPatch').LayoutPatch }
  | { path: string; expectedRevision: string; document: null }
export type LayoutSaveResult = { ok: true; snapshots: { path: string; snapshot: LayoutSnapshot }[] } | { ok: false; error: string; /** The layout changed meanwhile; reading it again helps. */ conflict?: true }
export const emptyLayout = (): DirectoryLayout => ({ format: LAYOUT_FORMAT, version: 1, items: {} })
export const missingLayout = (): LayoutSnapshot => ({ document: null, revision: null })
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const number = (v: unknown, min: number, max = 1e8): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

/** Reject unrelated layout.json files and invalid geometry before any write. Preserve extension fields. */
export function parseDirectoryLayout(value: unknown): DirectoryLayout {
  if (!object(value) || value.format !== LAYOUT_FORMAT || value.version !== 1 || !object(value.items)) {
    throw new Error('layout.json 不是受支持的画布布局（需要 format 和 version: 1），已保留原文件。')
  }
  if (value.canvas !== undefined && (!object(value.canvas) || !number(value.canvas.width, 240) || !number(value.canvas.height, 160) || (value.canvas.x !== undefined && !number(value.canvas.x, -1e8)) || (value.canvas.y !== undefined && !number(value.canvas.y, -1e8)))) throw new Error('画布尺寸无效。')
  let count = 0
  const checkItems = (items: Record<string, unknown>, groups = false) => {
    count += Object.keys(items).length
    if (count > 10000) throw new Error('布局条目超过 10000 项。')
    for (const [name, item] of Object.entries(items)) {
      if (!name || name.length > 255 || name.includes('\0') || (!groups && (name === '.' || name === '..' || name === LAYOUT_FILE || /[/\\]/.test(name)))) throw new Error('布局只能引用本目录下的文件名或分组标签。')
      if (!object(item) || !number(item.x, -1e8) || !number(item.y, -1e8) || !number(item.width, 1) || !number(item.height, 1)
        || (item.scale !== undefined && !number(item.scale, 0.000001, 10000))
        || (item.originX !== undefined && !number(item.originX, -1e8))
        || (item.originY !== undefined && !number(item.originY, -1e8))
        || (item.z !== undefined && !number(item.z, -1e8))
        || (item.id !== undefined && typeof item.id !== 'string')) throw new Error(`「${name}」的布局坐标或尺寸无效。`)
      if (groups && item.items !== undefined) {
        if (!object(item.items)) throw new Error('分组内部布局无效。')
        checkItems(item.items)
      }
    }
  }
  checkItems(value.items)
  checkNotes(value.notes)
  if (value.grouping !== undefined) {
    if (!object(value.grouping) || value.grouping.mode !== 'month' || !object(value.grouping.groups)) throw new Error('自动分组布局无效。')
    checkItems(value.grouping.groups, true)
  }
  return value as unknown as DirectoryLayout
}
