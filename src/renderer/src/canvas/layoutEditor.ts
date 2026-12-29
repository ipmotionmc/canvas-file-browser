import { emptyLayout, replaceLayoutId, type DirectoryLayout, type LayoutWrite, type LayoutItem, type GroupLayout } from '@core/directoryLayout'
import { applyPatch, diffLayout, invertPatch, replacePatchId, type LayoutPatch } from '@core/layoutPatch'
import type { FileSource } from '@core/types'
import { FolderDrop } from './folderDrop'
import type { FolderExit } from './folderExit'
import type { MediaRect } from './mediaGeometry'
import type { DragAlignment } from './dragAlignment'
import { layoutById, geometry, dragExpansion, dragSnapshot, snapshotGeometry, restoreGeometry, sameGeometry, bubbleLayout, setFrame, resizeFrame, resizePicture, contentBounds, type ResizeEdge, arrangeChildren, assignGeometry, frameBox, folderShape, type Geometry, type SpatialNode } from './spatialLayout'
import { seedPlacement, type SeedPoint } from './seedPlacement'
import type { Node } from './engine'
import { companions, isNote, notesOf, resizeNote, NoteNode } from './notes'
import { W0, GAP, type Layout } from './layout'

export interface LayoutEditState { active: boolean; busy: boolean; status: string; canUndo: boolean; canRedo: boolean }
interface Change { node: Node; before: DirectoryLayout; after: DirectoryLayout; patch: LayoutPatch }
interface HistoryStep { changes: Change[]; at: number; restoreCamera?: () => void }
interface Gesture {
  drop?: FolderDrop<Node>
  exit?: FolderExit
  expand?: () => void
  alignment?: DragAlignment
  bounds?: ReturnType<typeof contentBounds>
  limited?: boolean
  bypass: boolean
  topZ: number
  /** What is dragged is not always a file. */
  note?: NoteNode
  /** Things that move along without having been taken hold of. */
  riders: (Node | NoteNode)[]
  /** The notes of a folder as they were, when this adds, removes or rewrites some. */
  words?: { dir: Node; before: NoteNode[] | undefined; values: Map<NoteNode, NoteNode['note']> }
  node: Node; peers: Node[]; resize: ResizeEdge | false; x: number; y: number; zoom: number; before: Map<SpatialNode, Geometry>; moved: boolean; previousStatus: string; panX: number; panY: number; lastX: number; lastY: number }

/** A gesture is one reversible layout transaction, including ancestor frame expansion. */
export class LayoutEditor {
  active = false
  busy = false
  gesture: Gesture | null = null
  private epoch = 0
  private undoStack: HistoryStep[] = []
  private redoStack: HistoryStep[] = []
  get nextRedoAt() { return this.redoStack.at(-1)?.at ?? Infinity }
  replaceFolderId(oldId: string, id: string) {
    for (const step of [...this.undoStack, ...this.redoStack]) {
      for (const change of step.changes) {
        change.before = replaceLayoutId(change.before, oldId, id)
        change.after = replaceLayoutId(change.after, oldId, id)
        change.patch = replacePatchId(change.patch, oldId, id)
      }
    }
  }
  clearRedo() {
    if (!this.redoStack.length) return
    this.redoStack = []
    this.publish()
  }
  get lastUndoAt() { return this.undoStack.at(-1)?.at ?? 0 }
  private status = '拖动排版 · 拖动文件夹边角调整尺寸'
  constructor(private source: FileSource, private hooks: {
    folderExit?(node: Node, start: { x: number; y: number }, peers: Node[]): FolderExit | undefined
    alignment?(moving: Node[]): DragAlignment | undefined
    layoutChanged?(dir: Node): void
    committed?(): void
    currentNode?(path: string): Node | null
    /** Where a picture shows inside its slot. */
    picture?(node: Node, slot: MediaRect): MediaRect
    beginView?(): void; restoreView?(): void
    root(): Node | null; publish(state: LayoutEditState): void; notice(text: string): void
    refresh(paths: string[]): Promise<unknown>
  }) {}
  get interacting() { return !!this.gesture || this.busy }
  publish() { this.hooks.publish({ active: this.active, busy: this.busy, status: this.status, canUndo: !!this.undoStack.length, canRedo: !!this.redoStack.length }) }
  reset() { this.epoch++; this.busy = false; this.cancel(); this.active = !!this.source.saveLayouts; this.undoStack = []; this.redoStack = []; this.status = '拖动自由排版 · 选中文件夹、图片或视频可调整大小'; this.publish() }
  toggle() { if (this.busy) return; this.cancel(); this.active = !this.active; this.publish() }
  begin(node: Node, resize: ResizeEdge | false, x: number, y: number, zoom: number, peers?: Node[]) {
    const root = this.hooks.root()
    if (!root || (!node.parent && !resize) || !this.active || this.busy) return false
    const parent = this.owner(node.parent ?? node)
    if (parent.layoutSnapshot.error) { this.hooks.notice(`${parent.name}：${parent.layoutSnapshot.error}`); return false }

    this.hooks.beginView?.()
    const before = peers ? dragSnapshot(node, peers) : snapshotGeometry(root)
    const note = isNote(node) ? node : undefined, riders = resize || !node.parent ? [] : companions(peers?.length ? peers : [node])
    if (peers) for (const rider of riders) before.set(rider, geometry(rider))
    this.gesture = { note, riders, node, peers: peers?.length ? peers : [node], resize, x, y, zoom, before,
      moved: false, previousStatus: this.status, panX: 0, panY: 0, lastX: x, lastY: y, topZ: 0, bypass: false }
    this.status = resize ? node.kind === 'file' ? '调整大小 · 保持原比例' : '调整尺寸 · 内容保持原大小' : '拖动排版 · 边缘自动扩展'; this.publish(); return true
  }
  move(x: number, y: number, bypass = false) {
    const g = this.gesture
    if (!g) return
    if (Math.hypot(x - g.x, y - g.y) < 4 && !g.moved) return
    if (!g.moved && !g.resize && g.note) g.alignment = this.hooks.alignment?.(g.peers)
    else if (!g.moved && !g.resize) {
      g.drop = new FolderDrop(g.peers)
      g.exit = this.hooks.folderExit?.(g.node, { x: g.x, y: g.y }, g.peers)
      g.alignment = this.hooks.alignment?.(g.peers)
      for (const n of g.node.parent?.children ?? []) g.topZ = Math.max(g.topZ, n.z)
    }
    g.moved = true; g.lastX = x; g.lastY = y; g.bypass = bypass
    if (bypass) g.drop?.clear()
    restoreGeometry(g.before)
    if (g.exit?.update(x, y, g.panX * g.zoom, g.panY * g.zoom, bypass)) {
      g.alignment?.clear()
      return
    }
    const rawX = (x - g.x) / g.zoom + g.panX, rawY = (y - g.y) / g.zoom + g.panY
    const { dx, dy } = g.alignment?.move(rawX, rawY, g.panX, g.panY, bypass) ?? { dx: rawX, dy: rawY }
    if (g.resize && g.note) resizeNote(g.note, g.resize, dx, dy)
    else if (g.resize && g.node.kind === 'file') {
      const slot = frameBox(g.node), box = { x: slot.x, y: slot.y, w: slot.width, h: slot.height }, seen = this.hooks.picture?.(g.node, box) ?? box
      g.limited = resizePicture(g.node, g.resize, dx, dy, { x: seen.x, y: seen.y, right: seen.x + seen.w, bottom: seen.y + seen.h })
    }
    else if (g.resize) {
      // A frame drag never edits the children. Scan them only on the first move.
      if (g.bounds === undefined) g.bounds = contentBounds(g.node)
      g.limited = resizeFrame(g.node, g.resize, dx, dy, g.bounds)
    } else {
      let z = g.topZ
      for (const n of g.peers) {
        const old = g.before.get(n)!
        n.pos = { x: old.x + dx, y: old.y + dy }
        n.z = ++z
      }
    }
    for (const n of g.riders) { const old = g.before.get(n)!; n.pos = { x: old.x + dx, y: old.y + dy } }
    g.expand ??= dragExpansion(g.node, g.riders.length ? [...g.peers, ...g.riders] : g.peers)
    // Hold a nested folder's original boundary until it is dropped inside.
    if (!g.exit || bypass) g.expand()
  }
  bypassAlignment(bypass: boolean) {
    const g = this.gesture
    if (g && (g.alignment || g.exit || g.drop) && g.bypass !== bypass) this.move(g.lastX, g.lastY, bypass)
  }
  pan(dx: number, dy: number) {
    const g = this.gesture
    if (!g?.moved) return
    g.panX += dx; g.panY += dy; this.move(g.lastX, g.lastY, g.bypass)
  }
  cancel(keepView = false) {
    if (!this.gesture) return
    this.revert(this.gesture)
    if (!keepView) this.hooks.restoreView?.()
    this.status = keepView ? this.gesture.previousStatus : '已取消本次排版'
    this.gesture = null
    this.publish()
  }
  private revert(g: Gesture) {
    restoreGeometry(g.before)
    if (!g.words) return
    g.words.dir.notes = g.words.before
    for (const [n, note] of g.words.values) { n.set(note); n.saved = note }
  }
  async end(cancel = false, restoreCamera?: () => void) {
    const g = this.gesture, epoch = this.epoch
    if (!g) return
    if (cancel || !g.moved || g.exit?.preview) {
      this.cancel()
      if (!g.moved) { this.status = g.previousStatus; this.publish() }
      return
    }
    if (g.exit && !g.bypass) g.expand?.()
    this.gesture = null
    const changed = new Set<Node>()
    for (const [spatial, old] of g.before) {
      const n = spatial as Node
      if (!sameGeometry(old, geometry(n))) changed.add(n.parent ?? n)
    }
    if (g.words) changed.add(g.words.dir)
    for (const dir of changed) this.hooks.layoutChanged?.(dir)
    const affected = new Set([...changed].map(dir => this.owner(dir)))
    const changes = [...affected].map(node => {
      const shown = this.document(node, g.before), after = this.document(node)
      if (g.words?.dir === node) {
        const { before, values } = g.words, notes = before && Object.fromEntries(before.filter(n => !n.draft).map(n => [n.id, values.get(n)!]))
        if (notes && Object.keys(notes).length) shown.notes = notes; else delete shown.notes
      }
      return { node, before: node.layoutSnapshot.document ?? shown, after, patch: diffLayout(shown, after) }
    }).filter(c => c.patch.length)
    if (!changes.length) { this.status = g.previousStatus; this.publish(); return }
    const saved = await this.save(changes, false)
    if (epoch !== this.epoch) return
    if (saved) {
      this.redoStack = []
      this.hooks.committed?.()
      this.undoStack.push({ changes, at: performance.now(), restoreCamera })
      if (this.undoStack.length > 30) this.undoStack.shift()
    }
    else {
      this.revert(g)
      this.hooks.restoreView?.()
      for (const dir of changed) this.hooks.layoutChanged?.(dir)
    }
    this.publish()
    // Reconcile disk even on failure; failed writes must not leave an unsaved visual result.
    await this.hooks.refresh(changes.map(c => c.node.entry!.path))
  }
  async placeSeed(node: Node, point: SeedPoint & { prior?: Map<Node, Geometry> }) {
    const dir = node.parent
    if (!dir?.children || this.interacting || !this.begin(node, false, 0, 0, 1)) return
    this.gesture!.moved = true
    const others = dir.children.filter(n => n !== node)
    // The very first save can change the default grid. Keep the layout seen at right click.
    if (!dir.layoutSnapshot.document && point.prior) for (const other of others) {
      const old = point.prior.get(other)
      if (old && other.kind === 'file') assignGeometry(other, old)
    }
    assignGeometry(node, seedPlacement(point, node.entry?.seed ?? {}, others.map(frameBox)))
    bubbleLayout(node)
    await this.end()
  }
  async shiftSelection(nodes: Node[], offsets: { x: number; y: number }[], restoreCamera?: () => void) {
    if (this.interacting || !nodes.length || !this.begin(nodes[0], false, 0, 0, 1)) return
    this.gesture!.moved = true
    const own = new Set<unknown>(nodes)
    nodes.forEach((n, i) => {
      for (const rider of companions([n])) if (!own.has(rider)) rider.pos = { x: rider.pos.x + offsets[i].x, y: rider.pos.y + offsets[i].y }
      n.pos = { x: n.pos.x + offsets[i].x, y: n.pos.y + offsets[i].y }
    })
    bubbleLayout(nodes[0])
    await this.end(false, restoreCamera)
  }

  async resize(node: Node, width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    if (!this.begin(node, 'se', 0, 0, 1)) return
    this.gesture!.moved = true
    setFrame(node, width, height); bubbleLayout(node)
    await this.end()
  }
  async arrange(node: Node, top: number, rowGap = GAP) {
    const error = this.owner(node).layoutSnapshot.error
    if (error) { this.hooks.notice(error); return }
    if (!this.begin(node, 'se', 0, 0, 1)) return
    this.gesture!.moved = true
    arrangeChildren(node, top, rowGap)
    await this.end()
  }
  async gallery(node: Node, files: Node[], layout: Layout) {
    const error = this.owner(node).layoutSnapshot.error
    if (error) { this.hooks.notice(error); return }
    if (!this.begin(node, 'se', 0, 0, 1)) return
    this.gesture!.moved = true
    files.forEach((file, i) => {
      const cell = layout.cells[i]
      file.pos = { x: cell.x + node.originX, y: cell.y + node.originY }
      file.s = cell.w / W0; file.width = W0; file.height = cell.h / file.s
      file.originX = 0; file.originY = 0
    })
    // Keep the user's outer frame; only grow when necessary, without moving siblings.
    bubbleLayout(files[0] ?? node)
    await this.end()
  }
  /** Adds, changes or removes notes of one folder, as one step that can be undone. */
  async write(dir: Node, change: () => void) {
    if (this.interacting || !this.begin(dir, 'se', 0, 0, 1)) return false
    const g = this.gesture!, time = this.lastUndoAt
    g.words = { dir, before: dir.notes && [...dir.notes], values: new Map(dir.notes?.map(n => [n, n.note])) }
    g.moved = true
    change()
    bubbleLayout(dir.notes?.at(-1) ?? dir.children?.[0] ?? dir)
    await this.end()
    return this.lastUndoAt > time
  }
  /** Puts everything of one folder where a layout says. */
  async apply(dir: Node, layout: DirectoryLayout, notes: (dir: Node, layout: DirectoryLayout) => NoteNode[] | undefined) {
    return this.write(dir, () => {
      for (const child of dir.children ?? []) {
        const place = child.entry && Object.hasOwn(layout.items, child.name) ? layout.items[child.name] : undefined
        if (place) assignGeometry(child, { ...place, scale: place.scale ?? place.width / W0 })
      }
      dir.notes = notes(dir, layout)
      if (!dir.parent && layout.canvas) { dir.originX = layout.canvas.x ?? 0; dir.originY = layout.canvas.y ?? 0; dir.width = layout.canvas.width; dir.height = layout.canvas.height }
    })
  }
  undo() { return this.replay(true) }
  redo() { return this.replay(false) }

  private async replay(undo: boolean) {
    if (this.interacting) return
    const from = undo ? this.undoStack : this.redoStack
    const to = undo ? this.redoStack : this.undoStack
    const step = from.at(-1)
    if (!step) return
    const changes = step.changes.map(c => {
      const node = this.hooks.currentNode?.(c.node.entry!.path)
      return { ...c, node: node ?? c.node }
    })
    // Others may have worked in the same folder since. Only what this step touched goes back, and only
    // where nobody has changed it again: history must never overwrite a later edit.
    let kept = 0
    for (const c of changes) {
      const now = c.node.layoutSnapshot.document
      if (undo) c.patch = invertPatch(c.patch)
      if (JSON.stringify(now) === JSON.stringify(undo ? c.after : c.before)) { kept++; if (undo) c.after = c.before }
      else {
        const merged = applyPatch(now, c.patch, true)
        kept += merged.applied
        c.after = merged.document
      }
    }
    if (!kept) {
      from.length = 0
      this.status = '布局已更新，旧的排版记录已失效'
      this.hooks.notice(this.status)
      this.publish()
      return
    }
    const epoch = this.epoch, saved = await this.save(changes, undo)
    if (epoch !== this.epoch) return
    if (saved) {
      from.pop()
      to.push(step)
      if (!undo) this.status = '已重做并保存'
    }
    this.publish()
    await this.hooks.refresh(changes.map(c => c.node.entry!.path))
    if (saved && undo && epoch === this.epoch) step.restoreCamera?.()
  }
  private owner(node: Node): Node { return node.virtual ? this.owner(node.parent!) : node }
  private frame(node: Node, positions?: Map<SpatialNode, Geometry>) {
    const box = positions?.get(node) ?? geometry(node)
    return node.autoLayoutShape && node.autoLayoutShape !== folderShape(box)
      ? { ...box, autoLayoutShape: node.autoLayoutShape } : box
  }
  private items(node: Node, old: Record<string, LayoutItem>, positions?: Map<SpatialNode, Geometry>) {
    const items: DirectoryLayout['items'] = Object.create(null)
    const byId = layoutById(old)
    for (const c of node.children ?? []) {
      if (!c.entry) continue
      const prior = (Object.hasOwn(old, c.name) ? old[c.name] : undefined) ?? byId(c.entry.id)
      items[c.name] = { ...prior, ...this.frame(c, positions), id: c.entry.id }
    }
    return items
  }
  document(node: Node, positions?: Map<SpatialNode, Geometry>): DirectoryLayout {
    const old = node.layoutSnapshot.document ?? emptyLayout()
    const items = this.items(node, old.items, positions)
    // An edit to a visible sibling must not erase a hidden folder's placement.
    for (const entry of node.hiddenFolders ?? []) {
      const prior = Object.hasOwn(old.items, entry.name) ? old.items[entry.name] : undefined
      if (prior) items[entry.name] = { ...prior, id: entry.id }
    }
    const groups: Record<string, GroupLayout> = Object.create(null)
    for (const c of node.children ?? []) if (c.virtual) {
      const prior = old.grouping?.groups[c.name]
      // An unopened bucket keeps its saved inner layout without forcing any file loads.
      const hiddenItems: Record<string, LayoutItem> = Object.create(null)
      const savedItems = prior?.items ?? {}
      const byId = layoutById(savedItems)
      for (const entry of c.items ?? []) {
        const item = (Object.hasOwn(savedItems, entry.name) ? savedItems[entry.name] : undefined) ?? byId(entry.id)
        if (item) hiddenItems[entry.name] = { ...item, id: entry.id }
      }
      const inner = c.children ? this.items(c, savedItems, positions) : c.region ? savedItems : hiddenItems
      groups[c.name] = { ...prior, ...this.frame(c, positions), ...(c.children || prior?.items ? { items: inner } : {}) }
    }
    const { grouping: previousGrouping, notes: _, ...base } = old
    // Notes that are not shown, as in a folder grouped by month, are kept as they are.
    const notes = node.children && !node.bucketCount ? notesOf(node.notes, positions) : old.notes
    const grouped = node.bucketCount > 0 || !!previousGrouping
    const frame = positions?.get(node) ?? geometry(node)
    return { ...base, ...(grouped ? { grouping: { ...previousGrouping, mode: 'month' as const, groups } } : {}), ...(!node.parent ? { canvas: { x: frame.originX ?? 0, y: frame.originY ?? 0, width: frame.width / frame.scale, height: frame.height / frame.scale } } : {}), items, ...(notes && { notes }) }
  }
  private async save(changes: Change[], undo: boolean) {
    if (!this.source.saveLayouts) return false
    const epoch = this.epoch
    this.busy = true; this.status = '正在保存布局…'; this.publish()
    const writes: LayoutWrite[] = changes.map(c => ({ path: c.node.entry!.path, expectedRevision: c.node.layoutSnapshot.revision, document: c.after, patch: c.patch }))
    try {
      const result = await this.source.saveLayouts(writes)
      if (epoch !== this.epoch) return false
      if (!result.ok) throw new Error(result.error)
      for (const c of changes) {
        const snapshot = result.snapshots.find(s => s.path === c.node.entry!.path)?.snapshot
        if (snapshot) c.node.layoutSnapshot = snapshot
      }
      this.status = `${undo ? '已撤销并保存' : '已保存'} · ${changes.length} 个目录布局`
      return true
    } catch (error) {
      if (epoch !== this.epoch) return false
      this.status = '保存失败 · 已恢复磁盘布局'
      this.hooks.notice(error instanceof Error ? error.message : '无法保存布局，请检查目录权限。')
      return false
    } finally { if (epoch === this.epoch) { this.busy = false; this.publish() } }
  }
}
