import {
  emptyLayout,
  replaceLayoutId,
  LAYOUT_FILE,
  type DirectoryLayout,
  type LayoutItem,
  type LayoutSnapshot,
  type LayoutWrite,
  type LayoutSaveResult,
} from './directoryLayout'
import {
  groupEntries,
  moveMembers,
  parentPath,
  selectedMembers,
  undoGroup,
  type GroupHost,
  type Member,
} from './fileGroup'
import { leavingWith, shiftNote, splitNotes, type CanvasNotes } from './canvasNotes'
import { projectSeeds } from './seed'
import { applyPatch, diffLayout } from './layoutPatch'
import type { Entry } from './types'

interface Host extends GroupHost {
  readLayout(path: string): Promise<LayoutSnapshot>
  saveLayouts(writes: LayoutWrite[]): Promise<LayoutSaveResult>
  /** Keep what others changed in the same folders meanwhile, instead of refusing. */
  merge?: boolean
}

/** The rendered view includes fallback positions for files without a saved slot. */
export interface DirectoryView {
  path: string
  snapshot: LayoutSnapshot
  view: DirectoryLayout
}
export interface Change {
  path: string
  before: DirectoryLayout | null
  after: DirectoryLayout | null
}
export interface CanvasTransfer {
  kind: 'group' | 'dissolve' | 'move'
  from: string
  to: string
  members: Member[]
  selectedNames?: string[]
  folder?: Member
  removed?: boolean
  changes: Change[]
}

function write(path: string, revision: string | null, document: DirectoryLayout | null): LayoutWrite {
  if (document) return { path, expectedRevision: revision, document }
  if (!revision) throw Error('没有可还原的布局')
  return { path, expectedRevision: revision, document: null }
}

// Capture revisions before touching any files. If the batch fails, moveMembers
// puts the files back and the storage adapter rolls back any staged layouts.
async function prepare(host: Host, changes: Change[], reverse = false) {
  const writes: LayoutWrite[] = []
  for (const c of changes) {
    const now = await host.readLayout(c.path)
    const [expected, next] = reverse ? [c.after, c.before] : [c.before, c.after]
    const changed = JSON.stringify(expected) !== JSON.stringify(now.document)
    if (now.error || (changed && !host.merge)) throw Error(now.error || '布局已更新，未覆盖其他操作的更改')
    if (!changed ? expected || next : next || now.revision)
      writes.push(write(c.path, now.revision, changed && next && now.document ? applyPatch(now.document, diffLayout(expected, next), true).document : next))
  }
  return async () => {
    if (!writes.length) return
    const result = await host.saveLayouts(writes)
    if (!result.ok) throw Error(result.error)
  }
}

const itemScale = (item: LayoutItem) => item.scale ?? item.width / 1000

const visible = (item: LayoutItem) => ({ x: item.x + (item.originX ?? 0) * itemScale(item), y: item.y + (item.originY ?? 0) * itemScale(item), w: item.width, h: item.height })
/** Remarks on what leaves a folder go with it, and so does an area that would be left empty. */
export function takeNotes(view: DirectoryLayout, names: string[]): [stay: CanvasNotes | undefined, go: CanvasNotes | undefined] {
  if (!view.notes) return [undefined, undefined]
  const gone = new Set(names), boxes = (wanted: boolean) => Object.entries(view.items).filter(([name]) => gone.has(name) === wanted).map(([, item]) => visible(item))
  return splitNotes(view.notes, leavingWith(view.notes, boxes(true), boxes(false)))
}
const mapNotes = (notes: CanvasNotes, f: number, dx: number, dy: number) => Object.fromEntries(Object.entries(notes).map(([id, n]) => [id, shiftNote(n, f, dx, dy)]))
export const withNotes = <T extends DirectoryLayout>(view: T, notes: CanvasNotes | undefined): T => {
  const { notes: _, ...rest } = view
  return { ...rest, ...(notes && Object.keys(notes).length && { notes }) } as T
}
export { mapNotes }

/** Convert a child's local transform to its parent's coordinates without
 * incorporating the frame origin twice when left/top edges have expanded. */
export function liftItem(frame: LayoutItem, child: LayoutItem): LayoutItem {
  const scale = itemScale(frame)
  return {
    ...child,
    x: frame.x + scale * child.x,
    y: frame.y + scale * child.y,
    width: scale * child.width,
    height: scale * child.height,
    scale: scale * itemScale(child),
  }
}

export function enclose(
  view: DirectoryLayout,
  selected: Member[],
  folder: Member,
  margin: { side: number; top: number; bottom: number }
) {
  const items = Object.assign(Object.create(null), view.items) as Record<string, LayoutItem>
  const nested = emptyLayout()
  nested.items = Object.create(null)
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    z = -Infinity
  for (const entry of selected) {
    const item = items[entry.name]
    if (!item || item.id !== entry.id) throw Error('选区已变化，请在同一层重新框选')
    const left = item.x + (item.originX ?? 0) * itemScale(item),
      top = item.y + (item.originY ?? 0) * itemScale(item)
    x = Math.min(x, left - margin.side)
    y = Math.min(y, top - margin.top)
    right = Math.max(right, left + item.width + margin.side)
    bottom = Math.max(bottom, top + item.height + margin.bottom)
    z = Math.max(z, item.z ?? 0)
    delete items[entry.name]
  }
  const [stay, go] = takeNotes(view, selected.map(e => e.name))
  // An area reaches further than what is in it.
  for (const note of Object.values(go ?? {})) {
    x = Math.min(x, note.x - margin.side)
    y = Math.min(y, note.y - margin.side)
    right = Math.max(right, note.x + note.width + margin.side)
    bottom = Math.max(bottom, note.y + note.height + margin.side)
  }
  const width = Math.max(240, right - x),
    height = Math.max(160, bottom - y)
  for (const e of selected) {
    const item = view.items[e.name]
    nested.items[e.name] = { ...item, x: item.x - x, y: item.y - y }
  }
  if (go) nested.notes = mapNotes(go, 1, -x, -y)
  nested.canvas = { width, height }
  items[folder.name] = { id: folder.id, x, y, width, height, scale: 1, z }
  return { parent: withNotes({ ...view, items }, stay), nested }
}

export async function createCanvasGroup(
  host: Host,
  selected: Entry[],
  name: string,
  placement?: { dir: DirectoryView; margin: { side: number; top: number; bottom: number } }
): Promise<CanvasTransfer> {
  const group = await groupEntries(host, selected, name)
  const { parent, folder, members } = group
  const changes: Change[] = []
  try {
    if (placement) {
      const { dir, margin } = placement
      if (dir.path !== parent) throw Error('目录已变化')
      const slots = members.filter((m) => Object.hasOwn(dir.view.items, m.name))
      if (selected.some((e) => !Object.hasOwn(dir.view.items, e.name))) throw Error('目录已变化，请重选')
      const layout = enclose(dir.view, slots, folder, margin)
      changes.push(
        { path: parent, before: dir.snapshot.document, after: layout.parent },
        { path: folder.path, before: null, after: layout.nested }
      )
      const commit = await prepare(host, changes)
      await commit()
    }
    return { kind: 'group', from: parent, to: folder.path, members, folder, changes }
  } catch (error) {
    await undoGroup(host, group)
    throw error
  }
}

export async function dissolveFolder(
  host: Host,
  folder: Entry,
  parent: DirectoryView,
  child: DirectoryView
): Promise<CanvasTransfer> {
  if (folder.path !== child.path || parentPath(folder.path) !== parent.path) throw Error('项目根目录不能解散')
  const frame = parent.view.items[folder.name]
  if (!frame || frame.id !== folder.id || child.view.grouping) throw Error('请在同一层选择普通文件夹')
  const entries = projectSeeds(await host.list(child.path)).filter(
    (e) => e.name !== LAYOUT_FILE || !child.snapshot.document
  )
  if (!entries.length) throw Error('文件夹为空，无需解散')
  const members = await selectedMembers(host, entries, child.path)
  const items = Object.assign(Object.create(null), parent.view.items) as Record<string, LayoutItem>
  delete items[folder.name]
  for (const entry of entries) {
    const item = child.view.items[entry.name]
    if (!item || item.id !== entry.id) throw Error('目录内容已变化，请刷新后重试')
    if (Object.hasOwn(items, entry.name)) throw Error('上级目录存在同名文件，未移动任何项目')
    items[entry.name] = liftItem(frame, item)
  }
  const lifted = mapNotes(child.view.notes ?? {}, itemScale(frame), frame.x, frame.y)
  const changes: Change[] = [
    { path: parent.path, before: parent.snapshot.document, after: withNotes({ ...parent.view, items }, { ...parent.view.notes, ...lifted }) },
    { path: child.path, before: child.snapshot.document, after: null },
  ]
  const commit = await prepare(host, changes)
  if (!(await host.list(parent.path)).some((e) => e.path === folder.path && e.id === folder.id))
    throw Error('文件夹已变化')
  const moved = await moveMembers(host, members, child.path, parent.path, commit)
  const removed = await host.rmdirEmpty(child.path).then(
    (r) => r.ok,
    () => false
  )
  return { kind: 'dissolve', from: child.path, to: parent.path, folder, members: moved, removed, changes }
}

export async function moveCanvasEntries(
  host: Host,
  entries: Entry[],
  target: string,
  changes: Change[] = []
): Promise<CanvasTransfer> {
  if (!entries.length) throw Error('请先选择要移动的项目')
  const from = parentPath(entries[0].path)
  if (from === target) throw Error('所选项目已在该目录中')
  if (entries.some((e) => parentPath(e.path) !== from)) throw Error('请移动同一目录下的项目')
  const members = await selectedMembers(host, entries, from)
  const commit = await prepare(host, changes)
  return { kind: 'move', from, to: target, selectedNames: entries.map(e => e.name), members: await moveMembers(host, members, from, target, commit), changes }
}

export function replaceTransferId(op: CanvasTransfer, oldId: string, id: string): CanvasTransfer {
  const update = (member: Member) => member.id === oldId ? { ...member, id } : member
  return {
    ...op,
    folder: op.folder && update(op.folder),
    members: op.members.map(update),
    changes: op.changes.map(c => ({
      path: c.path,
      before: replaceLayoutId(c.before, oldId, id),
      after: replaceLayoutId(c.after, oldId, id),
    })),
  }
}

export async function undoCanvasTransfer(host: Host, op: CanvasTransfer) {
  const { kind, from, to, folder, members, changes } = op
  if (kind === 'group' && folder) {
    const commit = await prepare(host, changes, true)
    return { retained: !(await undoGroup(host, { parent: from, folder, members }, commit)) }
  }
  let created: Member | undefined
  if (kind === 'dissolve' && folder) {
    const existing = (await host.list(to)).find((e) => e.path === from)
    if (op.removed) {
      if (existing) throw Error('原分组名称已被占用')
      const result = await host.mkdir(to, folder.name)
      if (!result.ok) throw Error(result.error)
      if (result.path !== from) {
        await host.rmdirEmpty(result.path)
        throw Error('原分组名称已被占用')
      }
      created = (await host.list(to)).find((e) => e.path === from && e.kind === 'dir')
      if (!created) throw Error('原分组已变化')
    } else if (existing?.id !== folder.id) throw Error('原分组已变化')
  }
  try {
    const restored = created && folder ? replaceTransferId(op, folder.id, created.id) : op
    const commit = await prepare(host, restored.changes, true)
    await moveMembers(host, members, to, from, commit)
    return { created }
  } catch (error) {
    if (created) await host.rmdirEmpty(from).catch(() => {})
    throw error
  }
}

/** Replay the original transfer, never recalculate placement or pick a new name.
 * Reuse the same revision checks, rollback and non-empty folder protections as undo. */
export async function redoCanvasTransfer(host: Host, op: CanvasTransfer): Promise<CanvasTransfer> {
  const { from, to, folder, kind, changes } = op
  const files = await host.list(from)
  const byName = new Map(files.map(file => [file.name, file]))
  const members = op.members.map(member => {
    const file = byName.get(member.name)
    if (!file || file.id !== member.id) throw Error('文件已变化，无法重做')
    return file
  })
  const ids = new Set(members.map(file => file.id))
  const visible = projectSeeds(files).filter(file => ids.has(file.id))
  const current = await selectedMembers(host, visible, from)
  if (current.length !== members.length || current.some(file => !ids.has(file.id)))
    throw Error('配套文件已变化，无法重做')
  if (kind === 'move') {
    const commit = await prepare(host, changes)
    return { ...op, members: await moveMembers(host, members, from, to, commit) }
  }
  if (!folder) throw Error('找不到原分组')
  const reverse: CanvasTransfer = {
    kind: kind === 'group' ? 'dissolve' : 'group',
    from: to, to: from, members, folder,
    removed: kind === 'group' && op.removed !== false,
    changes: changes.map(c => ({ path: c.path, before: c.after, after: c.before })),
  }
  const result = await undoCanvasTransfer(host, reverse)
  if (result.created) return replaceTransferId(op, folder.id, result.created.id)
  return { ...op, removed: kind === 'dissolve' ? !result.retained : undefined }
}
