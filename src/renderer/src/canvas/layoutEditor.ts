import { emptyLayout, type DirectoryLayout, type LayoutWrite, type LayoutItem, type GroupLayout } from '@core/directoryLayout'
import type { FileSource } from '@core/types'
import { geometry, snapshotGeometry, restoreGeometry, sameGeometry, bubbleLayout, setFrame, arrangeChildren, type Geometry, type SpatialNode } from './spatialLayout'
import type { Node } from './engine'
import { W0, GAP, type Layout } from './layout'

export type ResizeAxis = 'width' | 'height' | 'both'
export interface LayoutEditState { active: boolean; busy: boolean; status: string; canUndo: boolean }
interface Change { node: Node; before: DirectoryLayout; after: DirectoryLayout }
interface Gesture { node: Node; resize: ResizeAxis | false; x: number; y: number; zoom: number; before: Map<SpatialNode, Geometry>; moved: boolean; previousStatus: string; panX: number; panY: number; lastX: number; lastY: number }

/** A gesture is one reversible layout transaction, including ancestor frame expansion. */
export class LayoutEditor {
  active = false
  busy = false
  gesture: Gesture | null = null
  private epoch = 0
  private undoStack: { changes: Change[]; at: number }[] = []
  get lastUndoAt() { return this.undoStack.at(-1)?.at ?? 0 }
  private status = '拖动排版 · 文件夹右下角调整尺寸'
  constructor(private source: FileSource, private hooks: {
    beginView?(): void; restoreView?(): void
    root(): Node | null; publish(state: LayoutEditState): void; notice(text: string): void
    refresh(paths: string[]): Promise<unknown>
  }) {}
  get interacting() { return !!this.gesture || this.busy }
  publish() { this.hooks.publish({ active: this.active, busy: this.busy, status: this.status, canUndo: !!this.undoStack.length }) }
  reset() { this.epoch++; this.busy = false; this.cancel(); this.active = !!this.source.saveLayouts; this.undoStack = []; this.status = '拖动自由排版 · 选中文件夹可调整宽高'; this.publish() }
  toggle() { if (this.busy) return; this.cancel(); this.active = !this.active; this.publish() }
  begin(node: Node, resize: ResizeAxis | false, x: number, y: number, zoom: number) {
    const root = this.hooks.root()
    if (!root || (!node.parent && !resize) || !this.active || this.busy) return false
    const parent = this.owner(node.parent ?? node)
    if (parent.layoutSnapshot.error) { this.hooks.notice(`${parent.name}：${parent.layoutSnapshot.error}`); return false }

    this.hooks.beginView?.()
    this.gesture = { node, resize, x, y, zoom, before: snapshotGeometry(root), moved: false, previousStatus: this.status, panX: 0, panY: 0, lastX: x, lastY: y }
    this.status = resize ? '调整尺寸 · 内容保持原大小' : '拖动排版 · 边缘自动扩展'; this.publish(); return true
  }
  move(x: number, y: number) {
    const g = this.gesture
    if (!g) return
    if (Math.hypot(x - g.x, y - g.y) < 4 && !g.moved) return
    g.moved = true; g.lastX = x; g.lastY = y
    restoreGeometry(g.before)
    const original = g.before.get(g.node)!, dx = (x - g.x) / g.zoom + g.panX, dy = (y - g.y) / g.zoom + g.panY
    if (g.resize) setFrame(g.node, original.width + (g.resize === 'height' ? 0 : dx), original.height + (g.resize === 'width' ? 0 : dy))
    else {
      g.node.pos = { x: original.x + dx, y: original.y + dy }
      g.node.z = Math.max(0, ...(g.node.parent?.children ?? []).map(n => n.z)) + 1
    }
    bubbleLayout(g.node)
  }
  pan(dx: number, dy: number) {
    const g = this.gesture
    if (!g?.moved) return
    g.panX += dx; g.panY += dy; this.move(g.lastX, g.lastY)
  }
  cancel() {
    if (this.gesture) { restoreGeometry(this.gesture.before); this.hooks.restoreView?.(); this.gesture = null; this.status = '已取消本次排版'; this.publish() }
  }
  /** Resolves true only when a change was saved (and pushed to the undo stack). */
  async end(cancel = false): Promise<boolean> {
    const g = this.gesture, epoch = this.epoch
    if (!g) return false
    if (cancel || !g.moved) {
      this.cancel()
      if (!g.moved) { this.status = g.previousStatus; this.publish() }
      return false
    }
    this.gesture = null
    const affected = new Set<Node>()
    for (const [spatial, old] of g.before) {
      const n = spatial as Node
      if (!sameGeometry(old, geometry(n))) affected.add(this.owner(n.parent ?? n))
    }
    const changes = [...affected].map(node => ({ node, before: this.document(node, g.before), after: this.document(node) }))
    if (!changes.length) { this.status = g.previousStatus; this.publish(); return false }
    const saved = await this.save(changes, false)
    if (epoch !== this.epoch) return false
    if (saved) { this.undoStack.push({ changes, at: performance.now() }); if (this.undoStack.length > 30) this.undoStack.shift() }
    else { restoreGeometry(g.before); this.hooks.restoreView?.() }
    this.publish()
    // Reconcile disk even on failure; failed writes must not leave an unsaved visual result.
    await this.hooks.refresh(changes.map(c => c.node.entry!.path))
    return !!saved
  }
  async resize(node: Node, width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    if (!this.begin(node, 'both', 0, 0, 1)) return
    this.gesture!.moved = true
    setFrame(node, width, height); bubbleLayout(node)
    await this.end()
  }
  async arrange(node: Node, top: number, rowGap = GAP, groups?: Node[][]) {
    const error = this.owner(node).layoutSnapshot.error
    if (error) { this.hooks.notice(error); return false }
    if (!this.begin(node, 'both', 0, 0, 1)) return false
    this.gesture!.moved = true
    arrangeChildren(node, top, rowGap, groups)
    return this.end()
  }
  async gallery(node: Node, files: Node[], layout: Layout) {
    const error = this.owner(node).layoutSnapshot.error
    if (error) { this.hooks.notice(error); return }
    if (!this.begin(node, 'both', 0, 0, 1)) return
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
  async undo() {
    if (this.interacting) return
    const changes = this.undoStack.at(-1)?.changes
    if (!changes) return
    // Do not apply an old undo over changes made by another writer.
    if (changes.some(c => JSON.stringify(c.node.layoutSnapshot.document) !== JSON.stringify(c.after))) {
      this.undoStack = []; this.status = '布局已更新，旧的撤销记录已失效'; this.publish(); return
    }
    const epoch = this.epoch, saved = await this.save(changes, true)
    if (epoch !== this.epoch) return
    if (saved) this.undoStack.pop()
    this.publish(); await this.hooks.refresh(changes.map(c => c.node.entry!.path))
  }
  private owner(node: Node): Node { return node.virtual ? this.owner(node.parent!) : node }
  private items(node: Node, old: Record<string, LayoutItem>, positions?: Map<SpatialNode, Geometry>) {
    const items: DirectoryLayout['items'] = Object.create(null)
    for (const c of node.children ?? []) {
      if (!c.entry) continue
      const prior = (Object.hasOwn(old, c.name) ? old[c.name] : undefined) ?? Object.values(old).find(v => v.id === c.entry!.id)
      items[c.name] = { ...prior, ...(positions?.get(c) ?? geometry(c)), id: c.entry.id }
    }
    return items
  }
  document(node: Node, positions?: Map<SpatialNode, Geometry>): DirectoryLayout {
    const old = node.layoutSnapshot.document ?? emptyLayout()
    const items = this.items(node, old.items, positions)
    const groups: Record<string, GroupLayout> = Object.create(null)
    for (const c of node.children ?? []) if (c.virtual) {
      const prior = old.grouping?.groups[c.name]
      // An unopened bucket keeps its saved inner layout without forcing any file loads.
      const hiddenItems: Record<string, LayoutItem> = Object.create(null)
      for (const entry of c.items ?? []) {
        const savedItems = prior?.items ?? {}
        const item = (Object.hasOwn(savedItems, entry.name) ? savedItems[entry.name] : undefined) ?? Object.values(savedItems).find(v => v.id === entry.id)
        if (item) hiddenItems[entry.name] = { ...item, id: entry.id }
      }
      const inner = c.children ? this.items(c, prior?.items ?? {}, positions) : hiddenItems
      groups[c.name] = { ...prior, ...(positions?.get(c) ?? geometry(c)), ...(c.children || prior?.items ? { items: inner } : {}) }
    }
    const { grouping: previousGrouping, ...base } = old
    const grouped = node.bucketCount > 0 || !!previousGrouping
    const frame = positions?.get(node) ?? geometry(node)
    return { ...base, ...(grouped ? { grouping: { ...previousGrouping, mode: 'month' as const, groups } } : {}), ...(!node.parent ? { canvas: { x: frame.originX ?? 0, y: frame.originY ?? 0, width: frame.width / frame.scale, height: frame.height / frame.scale } } : {}), items }
  }
  private async save(changes: Change[], undo: boolean) {
    if (!this.source.saveLayouts) return false
    const epoch = this.epoch
    this.busy = true; this.status = '正在保存布局…'; this.publish()
    const writes: LayoutWrite[] = changes.map(c => ({ path: c.node.entry!.path, expectedRevision: c.node.layoutSnapshot.revision, document: undo ? c.before : c.after }))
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
