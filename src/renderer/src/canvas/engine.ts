import type { CanvasScene } from '@core/canvasScene'
import { missingLayout, emptyLayout, LAYOUT_FILE, type LayoutSnapshot } from '@core/directoryLayout'
import { LayoutEditor, type LayoutEditState, type ResizeAxis } from './layoutEditor'
import { applyDirectoryLayout, expandFrame, bubbleLayout, frameBox, paintOrder, contentMinimum } from './spatialLayout'
import { entryRevision, isTextual, type Entry, type FileSource, type FileType } from '@core/types'
import { W0, H0, HEAD, GAP, planGrid, planMap, spanFor, type Layout } from './layout'
import { planGallery } from './galleryLayout'
import { mediaBounds, mediaCaption, type MediaRect } from './mediaGeometry'
import { focusArea, focusCamera, withinFocusArea } from './focusGeometry'
import { group, estimateSlots } from './buckets'
import { folderHeader, FOLDER_HEADER_HEIGHT, type FolderAction } from './folderHeader'
import { arrangeGroups, type ArrangeMode } from './arrangeOrder'
import { folderOpen, siblingsOpen } from './zoomTier'
import { fitName, wrapName } from './nameFit'
import { ThumbStore, HiresStore, HoverVideo } from './media'
import { TextStore, TextDoc, COLORS } from './text'
import { drawCsvPreview } from './csvPreview'

// 画布核心：从原型搬过来的相机（浮动原点）、归一化、三级语义缩放、滞回、预取、LRU 释放。
// 数据换成 FileSource，缩略图换成真实图片，加了选中、悬停播放视频、放大换原图。

const PREFETCH_RATIO = 0.75       // 预取阈值
const SWITCH_FADE_MS = 180         // 封面与内容之间的交叉淡化
const HIRES_PX = 480              // 图片屏幕宽度超过它换原图
const HOVER_PLAY_PX = 160         // 视频屏幕宽度超过它，悬停时播放
const FOCUS_PX = 320              // 路径跳转到文件时，可见内容长边的目标尺寸
const DRAG_MIN_PX = 40            // 文件小于这个宽度时按住拖动是平移，不是拖文件
const DRAG_START_PX = 4           // 按下后移动超过它才算开始拖
const SPRING_MS = 800             // 拖着东西停在收起的文件夹上这么久，自动飞进去
const SPRING_STILL_PX = 8         // 计时期间指针移动超过它就重新计时
const EDGE_PX = 40                // 拖到视口边缘这个范围内自动平移
const EDGE_DELAY_MS = 250         // 在边缘停这么久才开始平移，刚按住时离边缘近不会立刻滑走
const FLASH_MS = 1600             // 移动完成后新位置的高亮时长
const LONG_PRESS_MS = 350         // 在文件夹框内空白处按住不动这么久，拿起这个文件夹
const DBL_MS = 350, DBL_PX = 6    // 自己判断双击：两次点击都没移动、间隔和距离都够小
// 代码 / 文本文件的三层：缩略色条 → 叠符号标签 → 真实代码
const MINI_PX = 60                // 格子宽于它画缩略色条
const LABEL_PX = 140              // 宽于它叠符号标签
const CODE_PX = 560               // 宽于它画真实代码（字号 = 格宽 / 75）
const CODE_FS = 75
const WHEEL_LATCH_MS = 250        // 一次滚动手势滚的是文件，就一直滚文件，停顿这么久才会交还给画布

export type WheelMode = 'auto' | 'trackpad' | 'mouse'

export interface Config { expand: number; thumb: number; cache: number }

export interface MapOverview {
  x: number; y: number
  width: number; height: number
  nodes: { id: number; name: string; x: number; y: number; w: number; h: number; color: string }[]
  viewport: { x: number; y: number; w: number; h: number }
}
export interface Stats { fps: number; drawn: number; loaded: number; unloaded: number; depth: number; zoom: string; thumbs: number; count: number; map: MapOverview }
export interface NavigationState { canBack: boolean; canForward: boolean; moving: boolean; dir: Entry | null }

export interface Callbacks {
  /** Only direct input and user navigation animation; never loading, resize or host playback. */
  onCameraInput?(): void
  onLayoutEdit?(state: LayoutEditState): void
  onPath(path: Node[]): void
  onNavigation?(state: NavigationState): void
  onStats(s: Stats): void
  onOpen(files: Entry[], index: number): void
  onSelect(entry: Entry | null): void
  onEntryChange?(previous: Entry, current: Entry | null): void
  /** 拖拽放下：把 file 移到 dest。由界面层调用数据源执行，完成后回调 afterMove */
  onMove(file: Entry, dest: Entry): void
  /** 给用户的一句提示（比如拖放被拒绝的原因） */
  onNotice(text: string): void
  /** 代码文件进入 / 退出聚焦阅读（界面层在格子上盖真正的编辑器） */
  onFocus(entry: Entry | null): void
  /** 右键：target 是点中的文件或文件夹（点在自动分组上为 null），dir 是新建文件夹会放进去的真实目录 */
  onContextMenu(ctx: { x: number; y: number; target: Entry | null; dir: Entry; isRoot: boolean }): void
  /** The hover 整理 button on a folder. Without a handler it arranges in place (current order). */
  onArrangeMenu?(ctx: { x: number; y: number; dir: Entry }): void
}

/** 某一项当前在屏幕上的位置，给画布上方的 HTML 覆盖层（比如重命名输入框）定位用 */
export interface ScreenRect { x: number; y: number; w: number; h: number; kind: 'dir' | 'file'; expanded: boolean; labelY?: number }

type State = 'unloaded' | 'loading' | 'loaded' | 'error'

let nextId = 1
export class Node {
  id = nextId++
  depth: number
  pos = { x: 0, y: 0 }; s = 1              // 在父坐标系中的位置与缩放
  width = W0; height = H0
  originX = 0; originY = 0; z = 0
  layoutSnapshot: LayoutSnapshot = missingLayout()
  mediaSize: { revision: string; width: number; height: number } | null = null
  children: Node[] | null = null
  state: State = 'unloaded'
  expanded = false; lastSeen = 0; loadedAt = 0
  /** Sibling decision for this folder's subfolders (system v0.1); undefined until it draws them. */
  childrenExpanded: boolean | undefined = undefined
  /** When `expanded` last flipped, for the cross-fade between cover and contents. */
  expandedAt = 0
  childCount = 0; bucketCount = 0
  layout: Layout | null = null
  token = 0                                // 释放后作废进行中的加载
  pending: Promise<void> | null = null     // 进行中的加载，给需要等待的调用方（路径跳转）用
  flashAt = 0                              // 刚被移动过来，画一个渐隐的高亮
  scroll = 0                               // 代码格子滚到第几行（可以是小数）
  textVisible = 0                          // 上一帧代码格子里能放下几行
  opened = false                           // 被忽略的目录（node_modules 等）用户主动打开过

  constructor(
    public name: string,
    public kind: 'dir' | 'file',
    public parent: Node | null,
    public entry: Entry | null,            // 虚拟分组没有 entry
    public items: Entry[] | null = null,   // 虚拟分组预先分配到的条目
  ) {
    this.depth = parent ? parent.depth + 1 : 0
    if (kind === 'dir') {
      this.childCount = items ? items.length : entry?.childCount ?? 0
      this.placeholder()
    }
  }
  /** 加载前只知道条目数，先用等格布局画占位；加载后按子项权重重新布局 */
  placeholder() { this.layout = planGrid(new Array(estimateSlots(this.childCount)).fill(1)) }
  /** 真实所在的目录：自动分组只是视图，要穿过去 */
  get realDir(): Node | null {
    let p = this.parent
    while (p && p.virtual) p = p.parent
    return p
  }
  get virtual() { return !this.entry }
  /** node_modules 之类：默认折叠，不自动加载 */
  get ignored() { return !!this.entry?.ignored && !this.opened }
  get fileType(): FileType { return this.entry?.fileType ?? 'doc' }
}

// System v0.1: file types are told apart by shape and extension, not hue. Lightness differs only slightly.
const TYPE_COLOR: Record<FileType, string> = { video: '#a9b4b8', image: '#9aa7ab', audio: '#8d9b9f', code: '#b3bdc0', text: '#c6d0d2', doc: '#7f8c91' }
const TYPE_LABEL: Record<FileType, string> = { video: '视频', image: '图片', audio: '音频', code: '代码', text: '文本', doc: '文档' }
const DIR_FILL = ['#1b2025', '#1d2329', '#20262c']
// Area hues identify top-level places only. They deliberately avoid the accent (teal) and disk-change amber.
const DIRECTORY_COLORS = ['#7aa7f0', '#a38cf0', '#e48aa0', '#a6c86a', '#8fa3ad']
function directoryColor(node: Node): string {
  let branch = node
  while (branch.parent?.parent) branch = branch.parent
  let hash = 0
  for (const char of branch.name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return DIRECTORY_COLORS[hash % DIRECTORY_COLORS.length]
}
const ACCENT = '#9bd0bd'            // selection and focus only
const DISK = '#e0a54a'              // changes files on disk, nothing else
const TOOL_FILL = 'rgba(26,32,36,.94)', TOOL_LINE = '#2f393f', TOOL_HOVER = '#252e33'
const TEXT = '#e6ece9', TEXT_META = '#8d9b9f'
/** Opaque mix of a hue into a base fill, so overlapping regions never show through each other. */
function mix(hex: string, base: string, k: number) {
  const a = parseInt(hex.slice(1), 16), b = parseInt(base.slice(1), 16)
  const ch = (v: number, s: number) => (v >> s) & 255
  const c = [16, 8, 0].map(sh => Math.round(ch(b, sh) + (ch(a, sh) - ch(b, sh)) * k))
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('')
}
const FONT = '"IBM Plex Sans","PingFang SC","Microsoft YaHei",sans-serif'
const MONO = '"IBM Plex Mono",Menlo,monospace'

interface Cam { anchor: Node; ox: number; oy: number; z: number }
interface ViewPosition { cam: Cam; selected: Node | null }
interface Hit { node: Node; sx: number; sy: number; sw: number; sh: number }

const now = () => performance.now()
const inside = (x: number, y: number, n: Node) => {
  const box = frameBox(n)
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
}

export class CanvasEngine {
  readonly layoutEditor: LayoutEditor
  cfg: Config = { expand: 260, thumb: 60, cache: 300 }
  keyboardEnabled = true
  /** Space occupied by an overlay composer, without changing camera coordinates. */
  bottomInset = 0
  viewInsets = { horizontal: 112, vertical: 190 }
  updatesPaused = false

  private ctx: CanvasRenderingContext2D
  private VW = 0; private VH = 0; private dpr = 1
  private root: Node | null = null
  private cam!: Cam
  private externalCamera: { view: { x: number; y: number; zoom: number }; frame: { width: number; height: number } } | null = null
  private loadedDirs = new Set<Node>()
  private unloadCount = 0
  private frameNo = 0; private drawnCount = 0
  private drawnStack: Hit[] = []
  private drawnDirs: Hit[] = []; private drawnFiles: Hit[] = []
  private fly: { node: Node; from: Cam; to: { ox: number; oy: number; z: number }; t0: number; dur: number } | null = null
  private selected: Node | null = null
  private backViews: ViewPosition[] = []
  private forwardViews: ViewPosition[] = []
  private readerOrigin: ViewPosition | null = null
  private deliveryOrigin: ViewPosition | null = null
  private mouse: { x: number; y: number } | null = null
  private galleryPreparing = false
  private thumbs: ThumbStore; private hires: HiresStore; private video: HoverVideo
  private raf = 0
  private lastCrumbKey = ''
  private fpsAcc = 0; private fpsN = 0; private lastT = now()
  private disposers: (() => void)[] = []
  private disposed = false
  private observedDirs = new Set<Node>()
  private watchQueued = false
  private watchWaiters: (() => void)[] = []
  private dirtyPaths = new Set<string>()
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private refreshing = false
  wheelMode: WheelMode = 'auto'
  private layoutHome: Cam | null = null
  private layoutEdgeSince = Infinity
  private hold: { x: number; y: number; t0: number } | null = null   // 长按计时中，画一个进度圈
  private texts: TextStore
  private focus: Node | null = null                                    // 正在聚焦阅读的代码文件
  private pendingFocus: Node | null = null                             // 飞过去之后再聚焦
  private wheelLatch: { node: Node; until: number } | null = null
  private drawnLabels: { node: Node; line: number; x: number; y: number; w: number; h: number }[] = []
  private lastPadAt = -1e9
  private spaceHeld = false; private spaceUsed = false
  /** 拖文件的状态。target 是会真正放进去的目录（已穿过自动分组），hover 是指针下最小的框（可能是分组），用来计时自动飞入 */
  private drag: {
    node: Node
    target: Node | null; reason: string; via: string
    home: Cam                                           // 开始拖时的相机，Esc 取消时飞回来
    hover: Node | null; hoverSince: number; hoverX: number; hoverY: number
    edgeSince: number
    crumbEl: HTMLElement | null
    clientX: number; clientY: number
  } | null = null

  constructor(private canvas: HTMLCanvasElement, private source: FileSource, private cb: Callbacks) {
    this.layoutEditor = new LayoutEditor(source, {
      root: () => this.root,
      beginView: () => { this.layoutHome = { ...this.cam }; this.layoutEdgeSince = Infinity },
      restoreView: () => { if (this.layoutHome) this.cam = { ...this.layoutHome }; this.layoutHome = null },
      publish: state => cb.onLayoutEdit?.(state), notice: text => cb.onNotice(text),
      refresh: paths => this.refresh(paths),
    })
    this.ctx = canvas.getContext('2d')!
    this.thumbs = new ThumbStore(source)
    this.hires = new HiresStore(source)
    this.video = new HoverVideo(source)
    this.texts = new TextStore(source)
    if (source.onDirectoryChange) this.disposers.push(source.onDirectoryChange(event => {
      if (event.root === this.root?.entry?.path) this.queueRefresh(event.paths)
    }))
    this.bindInput()
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(canvas)
    this.disposers.push(() => ro.disconnect())
    this.resize()
    this.raf = requestAnimationFrame(this.frame)
  }

  dispose() {
    this.disposed = true
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    if (this.root?.entry) void this.source.watchDirectories?.(this.root.entry.path, []).catch(() => {})
    cancelAnimationFrame(this.raf)
    this.disposers.forEach(d => d())
    this.video.set(null)
    this.thumbs.dispose()
    this.hires.dispose()
  }

  setRoot(entry: Entry) {
    this.layoutEditor.reset()
    if (this.root) this.unloadDir(this.root)
    this.thumbs.clear()
    this.hires.clear()
    this.video.set(null)
    this.dirtyPaths.clear()
    this.unfocus()
    this.selected = null; this.cb.onSelect(null); this.fly = null
    this.backViews = []; this.forwardViews = []
    this.deliveryOrigin = null
    this.root = new Node(entry.name, 'dir', null, entry)
    this.cam = { anchor: this.root, ...this.fitView(this.root) }
    this.restoreExternalCamera()
    this.lastCrumbKey = ''
    this.ensureLoaded(this.root)
    this.publishNavigation()
  }

  captureScene(): CanvasScene | null {
    if (!this.root?.entry) return null
    const directories: CanvasScene['directories'] = []
    const visit = (n: Node) => {
      if (n.kind === 'dir' && n.entry && n.state === 'loaded') directories.push({ entry: n.entry, layout: this.layoutEditor.document(n) })
      n.children?.forEach(visit)
    }
    visit(this.root)
    return { root: this.root.entry, viewport:{ width:this.VW, height:this.VH }, frame:{ width:this.root.width, height:this.root.height }, camera: this.cameraView()!, directories, selected: this.selected?.entry ?? null }
  }

  /** Portable camera in root coordinates; no DOM pixels or floating anchor IDs escape. */
  cameraView(frame?: { width: number; height: number }) {
    if (!this.root) return null
    const c = this.camInFrame(this.cam, this.root)
    const bounds = frame ?? this.root
    const fit = Math.max(1e-9, Math.min(this.VW / bounds.width, this.VH / bounds.height))
    return { x: c.ox, y: c.oy, zoom: c.z / fit }
  }

  applyCamera(view: { x: number; y: number; zoom: number }, frame?: { width: number; height: number }) {
    const bounds = frame ?? this.root
    if (!bounds || ![view.x, view.y, view.zoom, bounds.width, bounds.height].every(Number.isFinite)
      || view.zoom <= 0 || bounds.width <= 0 || bounds.height <= 0) return
    // Retain the host's view across asynchronous root loading and container resizing.
    this.externalCamera = { view: { ...view }, frame: { width: bounds.width, height: bounds.height } }
    this.fly = null
    this.restoreExternalCamera()
  }

  private restoreExternalCamera() {
    if (!this.root || !this.externalCamera) return
    const { view, frame } = this.externalCamera
    const fit = Math.min(Math.max(1, this.VW) / frame.width, Math.max(1, this.VH) / frame.height)
    this.cam = { anchor: this.root, ox: view.x, oy: view.y, z: Math.max(1e-9, fit * view.zoom) }
  }

  private cameraInput() {
    if (this.externalCamera) {
      const view = this.cameraView(this.externalCamera.frame)
      if (view) this.externalCamera.view = view
    }
    this.cb.onCameraInput?.()
  }

  private fitZ(node = this.root) {
    return Math.max(0.000001, Math.min(
      Math.max(1, this.VW - this.viewInsets.horizontal) / (node?.width ?? W0),
      Math.max(1, this.VH - this.viewInsets.vertical - this.bottomInset) / (node?.height ?? H0),
    ))
  }

  private fitView(node: Node) {
    const z = this.fitZ(node)
    return { ox: node.originX + node.width / 2, oy: node.originY + node.height / 2 + this.bottomInset / (2 * z), z }
  }

  toggleLayout() { return this.setLayoutMode(!this.layoutEditor.active) }

  async setLayoutMode(active: boolean) {
    if (this.layoutEditor.interacting || !this.root || !this.source.saveLayouts) return
    const root = this.root
    if (active) {
      let dir = this.currentPath().at(-1)!
      if (dir.virtual) dir = dir.realDir!
      if (!(await this.load(dir)) || root !== this.root || this.disposed) return
      if (dir.layoutSnapshot.error) { this.cb.onNotice(dir.layoutSnapshot.error); return }
      // Editing a view never changes grouping or eagerly loads all of its files.
    }
    if (this.layoutEditor.active !== active) this.layoutEditor.toggle()
  }

  private async readDirectory(node: Node) {
    const path = node.entry!.path
    const [entries, snapshot] = await Promise.all([
      this.source.list(path),
      this.source.readLayout?.(path).catch(error => ({ ...missingLayout(), error: String(error) })) ?? Promise.resolve(missingLayout()),
    ])
    return { entries, snapshot }
  }


  // ---------- 加载与释放 ----------
  private ensureLoaded(node: Node) {
    if (this.layoutEditor.interacting || this.disposed || node.kind !== 'dir' || node.state !== 'unloaded' || node.ignored) return
    node.state = 'loading'
    const token = ++node.token
    const finish = (entries: Entry[], snapshot?: LayoutSnapshot) => {
      if (node.state !== 'loading' || node.token !== token) return
      if (this.layoutEditor.interacting) { node.state = 'unloaded'; return }
      if (snapshot) node.layoutSnapshot = snapshot
      this.rebuild(node, entries)
      if (node === this.root && !node.loadedAt && !this.fly && !this.externalCamera) this.cam = { anchor: node, ...this.fitView(node) }
      node.state = 'loaded'; node.loadedAt = now()
      this.loadedDirs.add(node)
    }
    if (node.items) finish(node.items)
    else {
      this.observedDirs.add(node)
      // Install the watcher before the first read so an early write is not missed.
      node.pending = this.syncWatches().then(async () => {
        if (node.token !== token || this.disposed) return
        try { const { entries, snapshot } = await this.readDirectory(node); finish(entries, snapshot) }
        catch { if (node.token === token) node.state = 'error' }
      }).finally(() => { if (node.token === token) node.pending = null })
    }
  }

  private syncWatches(): Promise<void> {
    return new Promise(resolve => {
      this.watchWaiters.push(resolve)
      if (this.watchQueued) return
      this.watchQueued = true
      queueMicrotask(() => {
        this.watchQueued = false
        const waiters = this.watchWaiters.splice(0)
        const root = this.root?.entry?.path
        const ready = !this.disposed && root
          ? this.source.watchDirectories?.(root, [...this.observedDirs].map(d => d.entry!.path))
          : undefined
        Promise.resolve(ready).catch(() => {
          this.cb.onNotice('自动更新暂不可用，可以使用顶部刷新按钮。')
        }).finally(() => waiters.forEach(done => done()))
      })
    })
  }

  private queueRefresh(paths: string[]) {
    if (this.disposed) return
    paths.forEach(path => this.dirtyPaths.add(path))
    if (this.refreshTimer || this.refreshing) return
    this.refreshTimer = setTimeout(async () => {
      this.refreshTimer = null
      if (this.layoutEditor.interacting || this.drag || this.hold || this.fly || this.updatesPaused) { this.queueRefresh([]); return }
      const root = this.root
      const dirty = [...this.dirtyPaths]; this.dirtyPaths.clear()
      this.refreshing = true
      try {
        await Promise.all([...this.observedDirs].filter(d => dirty.includes(d.entry!.path)).map(d => d.pending))
        if (root === this.root && !this.disposed) await this.refresh(dirty)
      } finally {
        this.refreshing = false
        if (this.dirtyPaths.size) this.queueRefresh([])
      }
    }, 100)
  }

  /** Explicit refresh and foreground recovery share the same incremental update path. */
  async refreshLoaded() {
    const root = this.root
    if (!root) return true
    await Promise.all([...this.observedDirs].map(d => d.pending))
    if (root !== this.root || this.disposed) return true
    return this.refresh([...this.observedDirs].map(d => d.entry!.path))
  }

  /** 等目录加载完；加载中被释放会重试 */
  private async load(node: Node): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      if (node.state === 'loaded') return true
      if (node.state === 'error') return false
      this.ensureLoaded(node)
      if (node.pending) await node.pending
    }
    return node.state === 'loaded'
  }

  /**
   * 用新条目重建子节点。按稳定 ID（分组按名字）复用已有节点，保留它们已加载的内容。
   * 相机存的是锚点自身坐标，锚点对象不换，父级重排版时画面就不会跳。
   */
  private rebuild(node: Node, entries: Entry[]) {
    if (node.layoutSnapshot.document) entries = entries.filter(e => e.name !== LAYOUT_FILE)
    const old = new Map<string, Node>()
    const byPath = new Map<string, Node>()
    for (const c of node.children ?? []) old.set(c.entry ? 'e' + c.entry.id : 'b' + c.name, c)
    for (const c of node.children ?? []) if (c.entry) byPath.set(c.entry.path, c)
    const doc = node.layoutSnapshot.document
    const g = node.items || (doc && !doc.grouping) ? { direct: entries, buckets: [] } : group(entries)
    const kids: Node[] = []
    for (const e of g.direct) {
      // Atomic saves replace the inode; retain the file's selection and camera node.
      const samePath = byPath.get(e.path)
      const r = old.get('e' + e.id) ?? (e.kind === 'file' && samePath?.entry && old.has('e' + samePath.entry.id) ? samePath : undefined)
      if (r && r.kind === e.kind) {
        old.delete('e' + r.entry!.id)
        const previous = r.entry!
        if (r.kind === 'dir' && r.entry && r.entry.path !== e.path) this.unloadDir(r)   // 改过名，里面的路径全过期了
        r.entry = e; r.name = e.name
        if (entryRevision(previous) !== entryRevision(e)) {
          if (this.selected === r) this.select(r)
          if (this.focus === r) this.cb.onFocus(e)
          this.cb.onEntryChange?.(previous, e)
        }
        if (r.kind === 'dir') { r.childCount = r.state === 'loaded' ? r.childCount : e.childCount ?? 0; if (r.state !== 'loaded') r.placeholder() }
        kids.push(r)
      } else kids.push(new Node(e.name, e.kind, node, e))
    }
    for (const b of g.buckets) {
      const r = old.get('b' + b.name)
      if (r) {
        old.delete('b' + b.name)
        r.items = b.items; r.childCount = b.items.length
        if (r.state === 'loaded') this.rebuild(r, b.items); else r.placeholder()
        kids.push(r)
      } else kids.push(new Node(b.name, 'dir', node, null, b.items))
    }
    for (const r of old.values()) {
      this.removed(r)
      if (r.kind === 'dir') this.unloadDir(r)
    }
    node.children = kids
    node.bucketCount = g.buckets.length
    node.childCount = entries.length
    if (this.selected === node) this.select(node)
    const mediaCount = kids.filter(k => k.kind === 'file' && (k.fileType === 'image' || k.fileType === 'video')).length
    node.layout = mediaCount >= Math.max(1, kids.length * .6)
      ? planGallery(kids.map(k => {
        const image = k.entry && this.thumbs.peek(k.entry)
        return image ? image.width / image.height : k.kind === 'dir' ? W0 / H0 : 4 / 3
      }))
      : planMap(kids.map(k => k.kind === 'dir' ? 1.2 + spanFor(k.childCount) * 0.1 : 1))
    this.reflowLayouts()
  }

  /** Recompute top-down frames, then bottom-up extents. A late child read cannot
   * leave an ancestor inflated after undo or an external layout replacement. */
  private reflowLayouts() {
    if (!this.root) return
    this.root.originX = this.root.layoutSnapshot.document?.canvas?.x ?? 0
    this.root.originY = this.root.layoutSnapshot.document?.canvas?.y ?? 0
    this.root.width = this.root.layoutSnapshot.document?.canvas?.width ?? W0
    this.root.height = this.root.layoutSnapshot.document?.canvas?.height ?? H0
    const visit = (node: Node) => {
      if (!node.children || !node.layout) return
      const groupItems = node.virtual ? node.parent?.layoutSnapshot.document?.grouping?.groups[node.name]?.items : undefined
      const document = node.virtual ? (groupItems ? { ...emptyLayout(), items: groupItems } : null) : node.layoutSnapshot.document
      applyDirectoryLayout(node.children, node.layout, document)
      node.children.forEach(visit)
      if (expandFrame(node)) bubbleLayout(node)
    }
    visit(this.root)
  }

  private removed(node: Node) {
    if (this.fly?.node === node) this.fly = null
    if (node.entry) this.cb.onEntryChange?.(node.entry, null)
    if (this.selected === node) this.select(null)
    if (this.focus === node || this.pendingFocus === node) this.unfocus()
    node.children?.forEach(child => this.removed(child))
  }

  /** 重新读取这些目录。它们的上一级也刷新，因为条目数变了会影响在上一级里占几格 */
  async refresh(dirPaths: string[]) {
    this.texts.invalidateCsv()
    const root = this.root
    if (!root || this.disposed) return true
    if (this.layoutEditor.interacting) { this.queueRefresh(dirPaths); return true }
    const want = new Set(dirPaths)
    const todo = new Set<Node>()
    for (const d of this.observedDirs) {
      if (want.has(d.entry!.path)) { todo.add(d); const p = d.realDir; if (p) todo.add(p) }
    }
    // 没加载的目标目录：找到它所在的已加载目录去刷新
    for (const d of [...this.loadedDirs]) for (const c of d.children ?? []) {
      if (c.kind === 'dir' && c.entry && want.has(c.entry.path)) { const p = d.virtual ? d.realDir : d; if (p) todo.add(p) }
    }
    let success = true
    await Promise.all([...todo].map(async d => {
      if (d.pending) await d.pending
      if (root !== this.root || this.disposed || !this.observedDirs.has(d)) return
      const token = ++d.token, path = d.entry!.path
      try {
        const { entries, snapshot } = await this.readDirectory(d)
        if (this.layoutEditor.interacting) { this.queueRefresh([path]); return }
        if (root === this.root && !this.disposed && d.token === token && this.observedDirs.has(d)) {
          d.layoutSnapshot = snapshot
          this.rebuild(d, entries); d.state = 'loaded'; this.loadedDirs.add(d)
        }
      } catch {
        if (root === this.root && !this.disposed && d.token === token && this.observedDirs.has(d)) {
          this.rebuild(d, []); d.state = 'error'; success = false
        }
      }
    }))
    if (root === this.root && !this.disposed) {
      if (this.layoutEditor.interacting) { this.queueRefresh(dirPaths); return true }
      this.reflowLayouts()
      this.reattachCam()
      this.lastCrumbKey = ''
      if (!success) this.cb.onNotice('部分目录暂时无法读取；恢复后会自动更新，也可以手动刷新。')
    }
    return success
  }

  /** 锚点被移出树时，沿父链退到仍在树里的节点 */
  private reattachCam() {
    const attached = (n: Node) => { for (let x = n; x.parent; x = x.parent) if (!x.parent.children?.includes(x)) return false; return true }
    while (this.cam.anchor.parent && !attached(this.cam.anchor)) Object.assign(this.cam, this.toParent(this.cam))
  }

  /** 移动完成：刷新两边目录，选中并高亮新位置的文件 */
  async afterMove(fromDir: string, toDir: string, newPath: string) {
    await this.refresh([fromDir, toDir])
    const n = this.findLoaded(newPath)
    this.select(n?.kind === 'file' ? n : null)
    if (n) n.flashAt = now()
  }

  private findLoaded(path: string): Node | null {
    if (this.root?.entry?.path === path) return this.root
    for (const d of this.loadedDirs) for (const c of d.children ?? []) if (c.entry?.path === path) return c
    return null
  }

  private unloadDir(node: Node) {
    node.children?.forEach(c => { if (c.kind === 'dir') this.unloadDir(c) })
    if (node.state === 'loaded') this.unloadCount++
    if (this.selected && this.selected.parent === node) { this.selected = null; this.cb.onSelect(null) }
    if (this.focus?.parent === node || this.pendingFocus?.parent === node) this.unfocus()
    node.children = null; node.state = 'unloaded'; node.expanded = false; node.childrenExpanded = undefined; node.token++
    this.loadedDirs.delete(node)
    if (this.observedDirs.delete(node)) void this.syncWatches()
  }

  private evictIfNeeded() {
    if (this.layoutEditor.interacting || this.loadedDirs.size <= this.cfg.cache) return
    const protectedSet = new Set<Node>()
    for (let a: Node | null = this.cam.anchor; a; a = a.parent) protectedSet.add(a)
    for (let a: Node | null = this.selected; a; a = a.parent) protectedSet.add(a)
    this.pruneHistory()
    for (const view of [...this.backViews, ...this.forwardViews, ...(this.readerOrigin ? [this.readerOrigin] : [])]) {
      for (let a: Node | null = view.cam.anchor; a; a = a.parent) protectedSet.add(a)
    }
    const candidates = [...this.loadedDirs].filter(d => !protectedSet.has(d)).sort((a, b) => a.lastSeen - b.lastSeen)
    const target = Math.floor(this.cfg.cache * 0.8)
    for (const d of candidates) {
      if (this.loadedDirs.size <= target) break
      if (!this.loadedDirs.has(d)) continue   // 已随父目录一起释放
      this.unloadDir(d)
    }
  }

  // ---------- 相机（浮动原点）----------
  // screen = (local - o) * z + center，local 为 anchor 节点自身坐标
  private toParent(c: Cam): Cam {
    const a = c.anchor
    return { anchor: a.parent!, ox: a.pos.x + c.ox * a.s, oy: a.pos.y + c.oy * a.s, z: c.z / a.s }
  }
  private toChild(c: Cam, child: Node): Cam {
    return { anchor: child, ox: (c.ox - child.pos.x) / child.s, oy: (c.oy - child.pos.y) / child.s, z: c.z * child.s }
  }
  private ancestors(n: Node) { const a: Node[] = []; for (let x: Node | null = n; x; x = x.parent) a.unshift(x); return a }
  private camInFrame(c: Cam, target: Node): Cam {
    let cur = { ...c }
    const ta = this.ancestors(target), ca = this.ancestors(cur.anchor)
    let common = 0
    while (common < ta.length && common < ca.length && ta[common] === ca[common]) common++
    while (cur.anchor !== ta[common - 1]) cur = this.toParent(cur)
    for (let i = common; i < ta.length; i++) cur = this.toChild(cur, ta[i])
    return cur
  }

  private normalize() {
    const cam = this.cam, VW = this.VW
    // 向上：anchor 在屏幕上比视口小，则切换到父节点
    while (cam.anchor.parent && cam.z * cam.anchor.width < VW) Object.assign(cam, this.toParent(cam))
    // 向下：某个子目录覆盖视口且包含屏幕中心，则切换到它
    for (;;) {
      const a = cam.anchor
      if (a.state !== 'loaded') break
      const c = paintOrder(a.children!).findLast(c => inside(cam.ox, cam.oy, c))
      if (!c || c.kind !== 'dir' || cam.z * c.s * c.width < VW) break
      Object.assign(cam, this.toChild(cam, c))
    }
    // 根目录不允许缩得太小
    if (cam.anchor === this.root) {
      const minZ = Math.min(VW / cam.anchor.width, this.VH / cam.anchor.height) * 0.5
      if (cam.z < minZ) cam.z = minZ
    }
    // 放大上限：中心落在文件上，文件最多放到 1.5 倍视口；落在空白处，anchor 最多 20 倍视口
    const a = cam.anchor
    const under = a.state === 'loaded' ? paintOrder(a.children!).findLast(c => inside(cam.ox, cam.oy, c)) ?? null : null
    if (under && under.kind === 'file') cam.z = Math.min(cam.z, VW * 1.5 / (under.s * under.width))
    else if (!under) cam.z = Math.min(cam.z, VW * 20 / a.width)
  }

  // ---------- 渲染 ----------
  private resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    const prevW = this.VW
    this.VW = this.canvas.clientWidth; this.VH = this.canvas.clientHeight
    this.canvas.width = Math.round(this.VW * this.dpr); this.canvas.height = Math.round(this.VH * this.dpr)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    if (this.externalCamera) { this.fly = null; this.restoreExternalCamera() }
    else if (this.cam && prevW === 0) this.cam.z = this.fitZ()
  }

  private clampRect(x: number, y: number, w: number, h: number) {
    const x0 = Math.max(x, -200), y0 = Math.max(y, -200)
    const x1 = Math.min(x + w, this.VW + 200), y1 = Math.min(y + h, this.VH + 200)
    return [x0, y0, x1 - x0, y1 - y0] as const
  }
  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    r = Math.max(0, Math.min(r, w / 2, h / 2))
    this.ctx.beginPath(); this.ctx.roundRect(x, y, w, h, r)
  }
  /** 0→1 over a short fade after a folder switches between cover and contents; 1 when motion is reduced. */
  private switchFade(node: Node) {
    if (this.reduceMotion) return 1
    return Math.min(1, (now() - node.expandedAt) / SWITCH_FADE_MS)
  }
  private readonly reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  /** File names: shorten the middle and keep the extension. */
  private fitName(name: string, maxW: number) { return fitName(name, maxW, t => this.ctx.measureText(t).width) }

  private fitText(text: string, maxW: number) {
    const ctx = this.ctx
    if (maxW <= 0) return ''
    if (ctx.measureText(text).width <= maxW) return text
    let lo = 0, hi = text.length
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, m) + '…').width <= maxW) lo = m; else hi = m - 1 }
    return text.slice(0, lo) + '…'
  }

  private drawNode(node: Node, ox: number, oy: number, z: number, alpha: number) {
    const { ctx, VW, VH, cfg } = this
    const sw = node.width * z, sh = node.height * z
    const sx = (node.originX - ox) * z + VW / 2, sy = (node.originY - oy) * z + VH / 2
    if (sx > VW || sy > VH || sx + sw < 0 || sy + sh + (node.kind === 'file' ? 22 : 0) < 0) return
    this.drawnCount++
    if (node.kind === 'file') { this.drawFile(node, sx, sy, sw, sh, alpha); return }
    this.drawnStack.push({ node, sx, sy, sw, sh })
    if (this.drag?.node === node) alpha *= 0.3
    if (node.ignored) { this.drawIgnored(node, sx, sy, sw, sh, alpha); return }

    // 展开/折叠：兄弟文件夹一起换档（父级按中位宽度决定），各自仍有滞回、下限与上限
    const wasExpanded = node.expanded
    node.expanded = folderOpen(node.expanded, sw, cfg.expand, node.parent?.childrenExpanded)
    if (node.expanded !== wasExpanded) node.expandedAt = now()
    // Read one visible level for honest folder covers; descendants still wait for zoom.
    if (node.expanded || sw >= Math.min(150, cfg.expand * PREFETCH_RATIO)) this.ensureLoaded(node)

    const [cx, cy, cw, ch] = this.clampRect(sx, sy, sw, sh)
    ctx.globalAlpha = alpha

    if (sw < 40) {
      // 层级 1：色块 + 数量
      // Marker tier: the area hue carries identity even when the folder is a few pixels wide.
      ctx.fillStyle = node.virtual ? '#34465c' : mix(directoryColor(node), '#1b2025', 0.32)
      this.roundRect(sx, sy, sw, sh, 2); ctx.fill()
      if (sw >= 26) {
        ctx.fillStyle = '#c8ced8'; ctx.font = `500 ${Math.max(8, sw * 0.3)}px ${FONT}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(String(node.childCount), sx + sw / 2, sy + sh / 2)
      }
      this.drawnDirs.push({ node, sx, sy, sw, sh })
      return
    }

    // The directory boundary stays visible at every scale; color belongs to its root branch.
    const tint = directoryColor(node)
    const regionHover = !!this.mouse && this.mouse.x >= sx && this.mouse.x <= sx + sw && this.mouse.y >= sy && this.mouse.y <= sy + sh
    ctx.fillStyle = node.parent ? mix(tint, DIR_FILL[node.depth % 3], 0.05) : '#171c21'
    this.roundRect(cx, cy, cw, ch, Math.min(18, sw * 0.035)); ctx.fill()
    ctx.strokeStyle = !node.parent ? '#30383e' : this.selected === node ? ACCENT : tint + (regionHover ? '80' : '4d')
    ctx.lineWidth = this.selected === node ? 1.5 : 1
    if (node.virtual) ctx.setLineDash([5, 5])
    ctx.stroke(); ctx.setLineDash([])
    this.drawnDirs.push({ node, sx, sy, sw, sh })

    const switchFade = this.switchFade(node)
    if (!node.expanded) {
      ctx.globalAlpha = alpha * switchFade
      this.drawDirectoryCover(node, sx, sy, sw, sh, alpha * switchFade, tint)
      ctx.globalAlpha = alpha
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha)
      return
    }

    if (node.state !== 'loaded') {
      // 占位格子
      ctx.setLineDash([Math.max(2, 4 * z), Math.max(2, 4 * z)])
      ctx.strokeStyle = '#3b4250'; ctx.lineWidth = 1
      for (const cell of node.layout!.cells) {
        const gx = sx + cell.x * z, gy = sy + cell.y * z, gw = cell.w * z, gh = cell.h * z
        if (gx > VW || gy > VH || gx + gw < 0 || gy + gh < 0) continue
        this.roundRect(gx, gy, gw, gh, 4); ctx.stroke()
      }
      ctx.setLineDash([])
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha)
      return
    }

    node.lastSeen = this.frameNo
    if (node.children!.length === 0) {
      ctx.fillStyle = '#5c6573'; ctx.font = `${Math.max(12, Math.min(28, sw * 0.03))}px ${FONT}`
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('空文件夹', sx + sw / 2, sy + sh / 2)
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha)
      return
    }
    const fade = Math.min(1, (now() - node.loadedAt) / 220, switchFade)
    node.childrenExpanded = siblingsOpen(node.childrenExpanded,
      node.children!.filter(c => c.kind === 'dir' && !c.ignored).map(c => c.width * z * c.s), cfg.expand)
    for (const c of paintOrder(node.children!)) {
      this.drawNode(c, (ox - c.pos.x) / c.s, (oy - c.pos.y) / c.s, z * c.s, alpha * fade)
    }
    // Chrome is drawn after this group's contents, before later siblings: no click-through.
    this.drawFolderHeader(node, sx, sy, sw, sh, alpha)
  }

  /**
   * System v0.1: no title bar. The folder name is written on the canvas like a place name, inside the
   * band the layout reserves at the top of every folder. The hit band keeps its fixed screen height so
   * dragging, header actions and arrange offsets behave exactly as before; only the drawing changed.
   */
  private drawFolderHeader(node: Node, sx: number, sy: number, sw: number, sh: number, alpha: number) {
    const h = folderHeader({ x: sx, y: sy, w: sw, h: sh }, this.VW)
    if (!h || h.w <= 0 || h.y + h.h < 0 || h.y > this.VH) return
    const { ctx } = this
    const hovered = !!this.mouse && this.mouse.x >= h.x && this.mouse.x <= h.x + h.w && this.mouse.y >= h.y && this.mouse.y <= h.y + h.h
    const active = hovered || this.selected === node
    const actions = node.virtual || !active ? [] : h.actions
    ctx.save(); ctx.globalAlpha = alpha
    // Places directly under the root read as areas (17px); deeper ones as sub-places (13px).
    const size = node.parent && node.parent.parent ? 13 : 17
    // An open folder whose reserved band is too thin for its name writes the name just above the
    // frame, like a place name beside its region, so it never covers the first row of content.
    const band = HEAD * sw / node.width
    const above = node.expanded && node.state === 'loaded' && !!node.parent && band < size * 1.6
    const left = above ? Math.max(sx, 0) + 4 : h.x + 14, mid = above ? sy - size * 0.75 : h.y + h.h / 2
    const titleEnd = Math.min(h.x + h.w - 12, ...actions.map(a => a.x - 10))
    const available = Math.max(0, titleEnd - left)
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `600 ${size}px ${FONT}`
    const meta = node.state === 'loading' ? '加载中' : node.state === 'error' ? '读取失败'
      : node.virtual ? `${node.childCount} 项 · 月份视图`
      : node.bucketCount ? `${node.childCount} 项 · ${node.bucketCount} 个分组` : `${node.childCount} 项`
    ctx.font = `11.5px ${FONT}`
    const metaW = ctx.measureText(meta).width + 8
    ctx.font = `600 ${size}px ${FONT}`
    const showMeta = available > metaW + 60
    const title = this.fitText(node.name, Math.max(0, available - (showMeta ? metaW : 0)))
    // A soft halo keeps the name legible where it crosses content, without drawing a bar.
    ctx.shadowColor = '#0f1316'; ctx.shadowBlur = 8
    ctx.fillStyle = TEXT; ctx.fillText(title, left, mid)
    if (showMeta) {
      const titleWidth = ctx.measureText(title).width
      ctx.font = `11.5px ${FONT}`; ctx.fillStyle = node.state === 'error' ? '#e5776f' : TEXT_META
      ctx.fillText(meta, left + titleWidth + 8, mid + 1)
    }
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0
    // Hover-only actions use the shared tool material.
    for (const a of actions) {
      const enabled = !this.layoutEditor.interacting && (a.action === 'menu' || this.layoutEditor.active)
      const hover = this.mouse && this.mouse.x >= a.x && this.mouse.x <= a.x + a.w && this.mouse.y >= a.y && this.mouse.y <= a.y + a.h
      ctx.fillStyle = hover && enabled ? TOOL_HOVER : TOOL_FILL
      this.roundRect(a.x, a.y, a.w, a.h, 8); ctx.fill()
      ctx.strokeStyle = TOOL_LINE; ctx.lineWidth = 1; ctx.stroke()
      ctx.fillStyle = enabled ? TEXT : '#657a7d'; ctx.font = `${a.action === 'menu' ? 15 : 12}px ${FONT}`
      ctx.textAlign = 'center'; ctx.fillText(a.action === 'menu' ? '···' : '整理', a.x + a.w / 2, a.y + a.h / 2)
    }
    this.drawnStack.push({ node, sx: h.x, sy: h.y, sw: h.w, sh: h.h })
    ctx.restore()
  }

  /** A cover uses only already loaded children. It never recursively reads a directory. */
  private drawDirectoryCover(node: Node, x: number, y: number, w: number, h: number, alpha: number, tint: string) {
    const { ctx } = this
    const pad = Math.max(10, w * 0.065)
    const fs = Math.max(10, Math.min(16, w * 0.075))
    const hasHeader = !!folderHeader({ x, y, w, h }, this.VW)
    if (!hasHeader) {
      ctx.fillStyle = tint
      if (node.virtual) {
        // Stacked sheets denote a view grouping, distinct from a filesystem folder.
        ctx.globalAlpha = alpha * .45; this.roundRect(x + pad + 4, y + pad - 3, 13, 10, 2); ctx.fill()
        ctx.globalAlpha = alpha; this.roundRect(x + pad, y + pad + 2, 13, 10, 2); ctx.fill()
      } else {
        this.roundRect(x + pad, y + pad, 15, 11, 2); ctx.fill()
        ctx.fillRect(x + pad + 1, y + pad - 2, 6, 3)
      }
      ctx.fillStyle = '#e2e9e9'; ctx.font = `500 ${fs}px ${FONT}`
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'
      ctx.fillText(this.fitText(node.name, w - pad * 2), x + pad, y + pad + 22)
    }
    if (w < 100) return
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillStyle = '#8e9ea7'; ctx.font = `${Math.max(9, fs * 0.76)}px ${FONT}`
    const description = node.state === 'error' ? '无法读取' : node.virtual ? `${node.childCount} 项 · 月份视图` : `${node.childCount} 项`
    ctx.fillText(description, x + pad, y + h - pad - 10)
    const children = node.children?.slice(0, 3) ?? []
    const coverY = hasHeader ? y + FOLDER_HEADER_HEIGHT + 10 : y + pad + 22 + fs + 12, coverH = y + h - pad - 24 - coverY
    if (coverH < 14) return
    if (!children.length) {
      ctx.fillStyle = tint + '18'
      this.roundRect(x + pad, coverY, w - pad * 2, coverH, 5); ctx.fill()
      ctx.fillStyle = '#8e9ea7'; ctx.font = `${Math.max(9, fs * 0.7)}px ${FONT}`
      ctx.textBaseline = 'middle'
      ctx.fillText(node.childCount === 0 ? '空文件夹' : '放大探索里面的文件', x + pad + 8, coverY + coverH / 2)
      return
    }
    const cw = (w - pad * 2 - (children.length - 1) * 6) / children.length
    children.forEach((child, i) => {
      const px = x + pad + i * (cw + 6)
      ctx.save()
      this.roundRect(px, coverY, cw, coverH, 4)
      ctx.fillStyle = child.kind === 'dir' ? directoryColor(child) + '25' : '#10181e'; ctx.fill(); ctx.clip()
      const media = child.entry && child.kind === 'file' && ['image', 'video'].includes(child.fileType)
      const thumb = media ? this.thumbs.get(child.entry!) : null
      const text = child.entry && child.kind === 'file' && isTextual(child.fileType) ? this.texts.get(child.entry) : null
      if (thumb) {
        const k = Math.max(cw / thumb.width, coverH / thumb.height)
        ctx.drawImage(thumb, px + (cw - thumb.width * k) / 2, coverY + (coverH - thumb.height * k) / 2, thumb.width * k, thumb.height * k)
      } else if (text instanceof TextDoc && text.bitmap) {
        ctx.drawImage(text.bitmap, px + 4, coverY + 4, cw - 8, coverH - 8)
      } else {
        ctx.fillStyle = child.kind === 'dir' ? tint : TYPE_COLOR[child.fileType]
        ctx.globalAlpha = alpha * 0.65
        this.roundRect(px + cw * 0.3, coverY + coverH * 0.28, cw * 0.4, coverH * 0.44, 2); ctx.fill()
      }
      ctx.restore()
    })
  }

  private drawFile(node: Node, sx: number, sy: number, sw: number, sh: number, alpha: number) {
    if (Math.max(sw, sh) < 6) return
    const { ctx } = this
    const type = node.fileType, entry = node.entry!
    const color = TYPE_COLOR[type]
    const media = type === 'image' || type === 'video'
    const detailSize = media ? Math.max(sw, sh) : sw
    const cachedPreview = media ? this.thumbs.peek(entry) : null
    const knownMedia = media && node.mediaSize?.revision === entryRevision(entry)
    if (this.drag?.node === node) alpha *= 0.3
    ctx.globalAlpha = alpha
    const register = (r: MediaRect) => {
      const hit = { node, sx: r.x, sy: r.y, sw: r.w, sh: r.h }
      this.drawnFiles.push(hit); this.drawnStack.push(hit)
    }
    if (detailSize < 40 && !cachedPreview && !knownMedia) {
      // 层级 1：只画一个带类型色的小块
      ctx.fillStyle = '#2a303a'; ctx.fillRect(sx, sy, sw, sh)
      ctx.fillStyle = color; ctx.globalAlpha = alpha * 0.7
      const d = Math.max(2, sw * 0.28)
      ctx.fillRect(sx + sw / 2 - d / 2, sy + sh / 2 - d / 2, d, d)
      ctx.globalAlpha = alpha
      register({ x: sx, y: sy, w: sw, h: sh })
      this.drawSelection(node, sx, sy, sw, sh)
      return
    }
    if (!media) register({ x: sx, y: sy, w: sw, h: sh })
    if (isTextual(type) && sw >= MINI_PX) {
      const doc = this.texts.get(entry)
      if (doc instanceof TextDoc) { this.drawText(node, doc, sx, sy, sw, sh, alpha); return }
    }
    this.roundRect(sx, sy, sw, sh, Math.min(6, sw * 0.04))
    if ((detailSize < this.cfg.thumb && !cachedPreview && !knownMedia) || !media) {
      if (media) register({ x: sx, y: sy, w: sw, h: sh })
      // 层级 2：图标 + 类型色（音频、文档一直停在这一级，放大后多显示信息）
      ctx.fillStyle = '#242a34'; ctx.fill()
      ctx.fillStyle = color
      const ic = Math.min(sw, sh) * 0.32
      this.roundRect(sx + sw / 2 - ic / 2, sy + sh / 2 - ic / 2 - (sw >= 70 ? sh * 0.06 : 0), ic, ic, ic * 0.2); ctx.fill()
      if (sw >= 200) {
        ctx.fillStyle = 'rgba(20,23,28,.8)'; ctx.font = `600 ${ic * 0.28}px ${MONO}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(ext(node.name), sx + sw / 2, sy + sh / 2 - sh * 0.06)
      }
      if (sw >= 70) {
        const fs = Math.max(9, Math.min(16, sw * 0.08))
        ctx.fillStyle = '#c6d0d2'; ctx.font = `${fs}px ${FONT}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'
        // Two lines when the tile has room; the last line shortens its middle and keeps the extension.
        const lines = wrapName(node.name, sw - 12, t => ctx.measureText(t).width, sh >= 150 ? 2 : 1)
        const base = sy + sh - Math.max(5, sh * 0.06)
        lines.forEach((line, i) => ctx.fillText(line, sx + sw / 2, base - (lines.length - 1 - i) * fs * 1.25))
      }
      if (sw >= 200) {
        ctx.fillStyle = '#6f7885'; ctx.font = `${Math.max(9, Math.min(13, sw * 0.05))}px ${MONO}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'top'
        ctx.fillText(`${TYPE_LABEL[type]} · ${fmtSize(entry.size)}`, sx + sw / 2, sy + sh * 0.62)
      }
      this.drawSelection(node, sx, sy, sw, sh)
      return
    }

    // Rendering, selection, drag hit testing and rename all share the image rectangle.
    let src: CanvasImageSource | null = null, iw = 0, ih = 0
    if (type === 'video' && detailSize >= HOVER_PLAY_PX && this.video.ready(entry)) {
      src = this.video.el; iw = this.video.el.videoWidth; ih = this.video.el.videoHeight
    }
    if (!src && type === 'image' && detailSize >= HIRES_PX) {
      const img = this.hires.get(entry)
      if (img) { src = img; iw = img.naturalWidth; ih = img.naturalHeight }
    }
    if (!src) {
      const preview = this.thumbs.get(entry)
      if (preview) { src = preview; iw = preview.width; ih = preview.height }
    }
    const revision = entryRevision(entry)
    if (iw && ih && (node.mediaSize?.revision !== revision || iw >= node.mediaSize.width)) node.mediaSize = { revision, width: iw, height: ih }
    const dimensions = node.mediaSize?.revision === revision ? node.mediaSize : null
    const image = mediaBounds({ x: sx, y: sy, w: sw, h: sh }, dimensions?.width ?? 0, dimensions?.height ?? 0)
    const { x, y, w, h } = image
    register(image)
    const caption = mediaCaption(image)
    // A visible filename remains clickable, but does not enlarge the image's selection.
    const mouseOver = (r: MediaRect) => !!this.mouse && this.mouse.x >= r.x && this.mouse.x <= r.x + r.w && this.mouse.y >= r.y && this.mouse.y <= r.y + r.h
    const emphasized = mouseOver(image) || mouseOver(caption) || this.selected === node
    const showLabel = emphasized || (Math.max(w, h) >= 84 && w >= 44)
    if (showLabel) this.drawnStack.push({ node, sx: caption.x, sy: caption.y, sw: caption.w, sh: caption.h })
    ctx.save()
    if (src && iw && ih) {
      ctx.save()
      this.roundRect(x, y, w, h, Math.min(3, w * .025))
      ctx.clip(); ctx.drawImage(src, x, y, w, h)
      ctx.restore()
    } else {
      ctx.fillStyle = '#ffffff04'; this.roundRect(x, y, w, h, 4); ctx.fill()
      ctx.fillStyle = '#87999b'; ctx.globalAlpha = alpha * .35
      const size = Math.min(w, h) * .28
      this.roundRect(x + (w - size) / 2, y + (h - size) / 2, size, size, size * .2); ctx.fill()
      ctx.globalAlpha = alpha
    }
    if (type === 'video' && w >= 32 && h >= 24) {
      if (src === this.video.el) {
        const video = this.video.el, progress = video.duration ? video.currentTime / video.duration : 0
        ctx.fillStyle = '#0008'; ctx.fillRect(x, y + h - 3, w, 3)
        ctx.fillStyle = ACCENT; ctx.fillRect(x, y + h - 3, w * progress, 3)
      } else {
        const r = Math.max(7, Math.min(22, w * .06)), bx = x + r + 6, by = y + h - r - 6
        ctx.fillStyle = '#0008'; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = '#fffffff0'; ctx.beginPath()
        ctx.moveTo(bx - r * .3, by - r * .45); ctx.lineTo(bx + r * .5, by); ctx.lineTo(bx - r * .3, by + r * .45); ctx.fill()
      }
    }
    if (showLabel) {
      ctx.fillStyle = emphasized ? '#e0e8e5' : '#a4b0b5'; ctx.font = `11px ${FONT}`
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      const left = Math.max(x, 0), right = Math.min(x + w, this.VW)
      ctx.fillText(this.fitName(node.name, Math.max(0, right - left)), left, caption.y + caption.h / 2)
    }
    ctx.restore()
    this.drawSelection(node, x, y, w, h)
  }

  /** 刚移动过来：外发光渐隐 */
  private drawFlash(node: Node, sx: number, sy: number, sw: number, sh: number) {
    const f = (now() - node.flashAt) / FLASH_MS
    if (f >= 1) return
    const { ctx } = this
    ctx.save(); ctx.globalAlpha = 1 - f
    ctx.shadowColor = ACCENT; ctx.shadowBlur = 24
    ctx.strokeStyle = ACCENT; ctx.lineWidth = 3
    const [x, y, w, h] = this.clampRect(sx - 3, sy - 3, sw + 6, sh + 6)
    this.roundRect(x, y, w, h, Math.min(10, sw * 0.04) + 3); ctx.stroke()
    ctx.restore()
  }

  private drawSelection(node: Node, sx: number, sy: number, sw: number, sh: number) {
    const { ctx } = this
    this.drawFlash(node, sx, sy, sw, sh)
    if (node !== this.selected) return
    ctx.save(); ctx.globalAlpha = 1
    ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5
    this.roundRect(sx - 1, sy - 1, sw + 2, sh + 2, Math.min(7, sw * 0.04) + 1); ctx.stroke()
    ctx.restore()
  }


  // ---------- 被忽略的目录 ----------
  /** node_modules 之类：斜线底纹的折叠块，标出条目数，双击才展开 */
  private drawIgnored(node: Node, sx: number, sy: number, sw: number, sh: number, alpha: number) {
    const { ctx } = this
    ctx.globalAlpha = alpha
    const [cx, cy, cw, ch] = this.clampRect(sx, sy, sw, sh)
    ctx.save()
    this.roundRect(cx, cy, cw, ch, Math.min(8, sw * 0.02)); ctx.fillStyle = '#181b20'; ctx.fill()
    ctx.clip()
    if (sw >= 24) {
      ctx.strokeStyle = 'rgba(255,255,255,.04)'; ctx.lineWidth = 1
      ctx.beginPath()
      for (let d = -ch; d < cw; d += 10) { ctx.moveTo(cx + d, cy + ch); ctx.lineTo(cx + d + ch, cy) }
      ctx.stroke()
    }
    ctx.restore()
    ctx.strokeStyle = '#2e333c'; ctx.setLineDash([4, 4]); this.roundRect(cx, cy, cw, ch, Math.min(8, sw * 0.02)); ctx.stroke(); ctx.setLineDash([])
    this.drawnDirs.push({ node, sx, sy, sw, sh })
    if (sw < 40) return
    const fs = Math.max(10, Math.min(16, sw * 0.07))
    ctx.fillStyle = '#8b94a3'; ctx.font = `500 ${fs}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(this.fitText(node.name, sw - 16), sx + 8, sy + 6)
    if (sw >= 90) {
      ctx.fillStyle = '#5c6573'; ctx.font = `${fs * 0.8}px ${FONT}`
      ctx.fillText(this.fitText(`已忽略 · ${node.childCount} 项${sw >= 180 ? ' · 双击展开' : ''}`, sw - 16), sx + 8, sy + 10 + fs)
    }
  }

  // ---------- 代码 / 文本 ----------
  /** 代码格子：远看缩略色条，中距离叠符号标签，近看画真实代码 */
  private drawText(node: Node, doc: TextDoc, sx: number, sy: number, sw: number, sh: number, alpha: number) {
    const { ctx } = this
    const code = sw >= CODE_PX
    const barH = code ? Math.min(Math.max(sh * 0.06, 22), 34) : sh * 0.2
    const ch = sh - barH
    ctx.save()
    const [kx, ky, kw, kh] = this.clampRect(sx, sy, sw, sh)
    this.roundRect(kx, ky, kw, kh, Math.min(6, sw * 0.04)); ctx.clip()
    ctx.fillStyle = '#1b1f26'; ctx.fillRect(kx, ky, kw, kh)
    if (doc.table) drawCsvPreview(ctx, doc, sx, sy, sw, ch)
    else if (code) this.drawCode(node, doc, sx, sy, sw, ch)
    else {
      const pad = Math.max(2, sw * 0.03)
      if (doc.bitmap) ctx.drawImage(doc.bitmap, sx + pad, sy + pad, sw - pad * 2, ch - pad * 2)
      if (sw >= LABEL_PX) this.drawLabels(node, doc, sx + pad, sy + pad, sw - pad * 2, ch - pad * 2)
    }
    // 底部名字栏
    const by = sy + ch
    ctx.fillStyle = '#242a34'; ctx.fillRect(kx, by, kw, barH)
    ctx.fillStyle = TYPE_COLOR[node.fileType]; ctx.fillRect(sx, by, Math.max(3, sw * 0.012), barH)
    const fs = Math.max(10, Math.min(14, barH * 0.5, sw * 0.075))
    const vx0 = Math.max(sx, 0), vx1 = Math.min(sx + sw, this.VW), vw = vx1 - vx0
    const meta = vw >= 220 ? doc.table ? `${doc.table.rows.length}${doc.truncated ? '+' : ''} 条 · ${doc.table.headers.length} 列` : `${doc.lines.length}${doc.truncated ? '+' : ''} 行` : ''
    ctx.textBaseline = 'middle'
    let metaW = 0
    if (meta) { ctx.font = `${fs * 0.85}px ${MONO}`; metaW = ctx.measureText(meta).width + 12 }
    ctx.fillStyle = '#e6e9ee'; ctx.font = `${fs}px ${FONT}`; ctx.textAlign = 'left'
    ctx.fillText(this.fitName(node.name, vw - 22 - metaW), vx0 + 12, by + barH / 2)
    if (meta) { ctx.fillStyle = '#8b94a3'; ctx.font = `${fs * 0.85}px ${MONO}`; ctx.textAlign = 'right'; ctx.fillText(meta, vx1 - 10, by + barH / 2) }
    ctx.restore()
    if (this.focus === node) {
      ctx.save(); ctx.globalAlpha = 1; ctx.strokeStyle = '#6c9ef8'; ctx.lineWidth = 2
      this.roundRect(kx - 1, ky - 1, kw + 2, kh + 2, 7); ctx.stroke(); ctx.restore()
    }
    this.drawSelection(node, sx, sy, sw, sh)
  }

  /** 真实代码：行号 + 着色，只画看得见的行；中文等宽字符按实际宽度排 */
  private drawCode(node: Node, doc: TextDoc, x: number, y: number, w: number, h: number) {
    const { ctx } = this
    const fs = w / CODE_FS, lineH = fs * 1.45, pad = fs * 0.9
    const n = doc.lines.length
    ctx.font = `${fs}px ${MONO}`
    const cw = ctx.measureText('0').width
    const gutter = (String(n).length + 2) * cw
    const visible = Math.max(1, Math.floor((h - pad * 2) / lineH))
    node.textVisible = visible
    const max = Math.max(0, n - visible + 2)
    if (node.scroll > max) node.scroll = max
    const first = Math.floor(node.scroll), off = (node.scroll - first) * lineH
    const top = Math.max(y, -lineH), bottom = Math.min(y + h, this.VH)
    const right = Math.min(x + w - fs, this.VW)
    const x0 = x + gutter + pad * 0.6
    ctx.save()
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
    ctx.fillStyle = '#1e222a'; ctx.fillRect(Math.max(x, -10), Math.max(y, -10), Math.min(gutter, this.VW + 20), Math.min(h, this.VH + 20))
    ctx.textBaseline = 'top'
    for (let i = first; i < n; i++) {
      const ly = y + pad + (i - first) * lineH - off
      if (ly > bottom) break
      if (ly + lineH < top) continue
      ctx.fillStyle = '#4b5263'; ctx.textAlign = 'right'
      ctx.fillText(String(i + 1), x + gutter - cw * 0.6, ly)
      ctx.textAlign = 'left'
      const line = doc.lines[i]
      let cx = x0, pos = 0
      const seg = (a: number, b: number, cls: number) => {
        if (b <= a || cx > right) return
        const t = line.slice(a, b)
        ctx.fillStyle = COLORS[cls]; ctx.fillText(t, cx, ly)
        cx += ctx.measureText(t).width
      }
      for (const [s0, e0, cls] of doc.tokens(i)) { seg(pos, s0, 0); seg(s0, e0, cls); pos = e0; if (cx > right) break }
      seg(pos, line.length, 0)
    }
    // 截断提示
    const endY = y + pad + (n - first) * lineH - off
    if (doc.truncated && endY < bottom) {
      ctx.fillStyle = '#e8a33c'; ctx.font = `${fs * 0.9}px ${FONT}`
      ctx.fillText('… 文件较大，画布上只显示开头部分。双击进入聚焦阅读查看全部', x0, endY + lineH * 0.3)
    }
    // 滚动条
    if (n > visible) {
      const th = Math.max(fs * 2, h * visible / n), ty = y + (h - th) * (node.scroll / Math.max(1, max))
      ctx.fillStyle = 'rgba(255,255,255,.12)'; this.roundRect(x + w - fs * 0.6, ty, fs * 0.35, th, fs * 0.2); ctx.fill()
    }
    ctx.restore()
  }

  /** 符号标签：类、函数、标题，按它在缩略色条上的位置摆，重叠就跳过 */
  private drawLabels(node: Node, doc: TextDoc, x: number, y: number, w: number, h: number) {
    const { ctx } = this
    const m = doc.mini
    const kx = w / m.W, ky = h / m.H
    const fs = Math.max(9, Math.min(15, w * 0.042))
    const members = w >= 320
    const placed: number[][] = []
    ctx.font = `600 ${fs}px ${MONO}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    for (const sym of doc.symbols) {
      if (sym.member && !members) continue
      const col = Math.floor(sym.line / m.rows), row = sym.line % m.rows
      if (col >= m.cols) break
      const icon = sym.kind === 'class' ? '◆ ' : sym.kind === 'type' ? '◇ ' : sym.kind === 'head' ? '# ' : 'ƒ '
      const text = icon + sym.name
      const tw = Math.min(ctx.measureText(text).width + 10, w), th = fs + 6
      const bx = Math.min(x + (col * m.colW + 2) * kx, x + w - tw), by = Math.min(y + row * m.rowH * ky - th / 2, y + h - th)
      if (placed.some(([a, b, c, d]) => bx < a + c && bx + tw > a && by < b + d && by + th > b)) continue
      placed.push([bx, by, tw, th])
      ctx.fillStyle = 'rgba(14,16,20,.88)'; this.roundRect(bx, by, tw, th, 4); ctx.fill()
      ctx.fillStyle = sym.kind === 'class' ? '#e5c07b' : sym.kind === 'type' ? '#56b6c2' : sym.kind === 'head' ? '#e6e9ee' : '#61afef'
      ctx.fillText(this.fitText(text, tw - 10), bx + 5, by + th / 2)
      this.drawnLabels.push({ node, line: sym.line, x: bx, y: by, w: tw, h: th })
      if (placed.length >= 40) break
    }
  }

  // ---------- 聚焦阅读 ----------
  /** 飞过去让代码格子铺满，然后通知界面盖上真正的编辑器 */
  focusText(node: Node) {
    const origin = this.readerOrigin ?? this.captureView()
    this.select(node)
    if (this.focus && this.focus !== node) this.unfocus()
    this.readerOrigin = origin
    this.pendingFocus = node
    this.flyTo(node)
  }

  unfocus() {
    const had = this.focus
    this.focus = null; this.pendingFocus = null; this.readerOrigin = null
    if (had) this.cb.onFocus(null)
  }

  closeReader() {
    const origin = this.readerOrigin
    this.unfocus()
    if (origin && this.attached(origin.cam.anchor)) this.restoreView(origin)
  }

  /** 编辑器覆盖层的位置：代码区（不含底部名字栏）和对应的字号 */
  codeRect(path: string): { x: number; y: number; w: number; h: number; fs: number } | null {
    const n = this.focus
    if (!n || n.entry?.path !== path) return null
    const r = this.screenRect(n)
    const barH = Math.min(Math.max(r.h * 0.06, 22), 34)
    return { x: r.x, y: r.y, w: r.w, h: r.h - barH, fs: r.w / CODE_FS }
  }

  /** 编辑器和画布共用滚动位置：退出聚焦后画布停在同一行 */
  getScroll(path: string) { return this.findLoaded(path)?.scroll ?? 0 }
  setScroll(path: string, line: number) { const n = this.findLoaded(path); if (n) n.scroll = Math.max(0, line) }

  // ---------- 面包屑 ----------
  private currentPath(): Node[] {
    const VW = this.VW
    let c = { ...this.cam }
    if (c.anchor.kind === 'file') c = this.toParent(c)
    while (c.anchor.parent && !(c.ox >= c.anchor.originX && c.ox <= c.anchor.originX + c.anchor.width && c.oy >= c.anchor.originY && c.oy <= c.anchor.originY + c.anchor.height)) c = this.toParent(c)
    const path = this.ancestors(c.anchor)
    for (;;) {
      const a = c.anchor
      if (a.state !== 'loaded') break
      const hit = paintOrder(a.children!).findLast(k => inside(c.ox, c.oy, k))
      if (!hit || hit.kind !== 'dir' || c.z * hit.s * hit.width < VW * 0.45) break
      c = this.toChild(c, hit); path.push(hit)
    }
    return path
  }

  // ---------- 飞行动画 ----------
  /** 飞到 node；to 是 node 自身坐标系里的目标相机，默认适配视口 */
  flyTo(node: Node, to = this.fitView(node)) {
    const from = this.camInFrame(this.cam, node)
    const dist = Math.abs(Math.log(to.z / from.z)) + Math.hypot(from.ox - to.ox, from.oy - to.oy) * from.z / this.VW
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.fly = { node, from, to, t0: now(), dur: reduce ? 1 : Math.min(1100, 350 + dist * 160) }
    this.cameraInput()
    this.publishNavigation()
  }

  private attached(node: Node): boolean {
    let n = node
    while (n.parent) {
      if (!n.parent.children?.includes(n)) return false
      n = n.parent
    }
    return n === this.root
  }

  private captureView(): ViewPosition {
    // Anchor history to the directory the user sees, not the floating rendering origin.
    // Parent reflow then preserves the local view, and deleted destinations can be removed.
    const cam = this.fly ? { anchor: this.fly.node, ...this.fly.to }
      : this.camInFrame(this.cam, this.currentPath().at(-1)!)
    return { cam, selected: this.selected }
  }

  private pruneHistory() {
    this.backViews = this.backViews.filter(v => this.attached(v.cam.anchor))
    this.forwardViews = this.forwardViews.filter(v => this.attached(v.cam.anchor))
  }

  get navigation(): NavigationState {
    this.pruneHistory()
    return { canBack: this.backViews.length > 0, canForward: this.forwardViews.length > 0, moving: !!this.fly || !!this.drag, dir: this.currentDir() }
  }

  private publishNavigation() { this.cb.onNavigation?.(this.navigation) }

  /** Explicit directory jumps remember the exact previous camera, including pan and zoom. */
  private navigateTo(node: Node, to = this.fitView(node)) {
    const before = this.captureView(), local = this.camInFrame(before.cam, node)
    if (Math.abs(local.z / to.z - 1) > 0.001 || Math.hypot(local.ox - to.ox, local.oy - to.oy) * to.z > 1) {
      this.backViews.push(before)
      if (this.backViews.length > 40) this.backViews.shift()
      this.forwardViews = []
    }
    this.unfocus(); this.select(null)
    this.flyTo(node, to)
  }

  private restoreView(view: ViewPosition) {
    this.unfocus()
    this.select(view.selected && this.attached(view.selected) ? view.selected : null)
    this.flyTo(view.cam.anchor, view.cam)
  }

  back() {
    if (!this.root) return
    this.pruneHistory()
    const view = this.backViews.pop()
    if (!view) return
    this.forwardViews.push(this.captureView()); this.restoreView(view)
  }

  beginDeliveryReview() {
    if (this.root && !this.deliveryOrigin) this.deliveryOrigin = this.captureView()
  }

  endDeliveryReview() {
    const origin = this.deliveryOrigin
    this.deliveryOrigin = null
    this.closeReader()
    if (origin && this.attached(origin.cam.anchor)) this.restoreView(origin)
  }

  forward() {
    if (!this.root) return
    this.pruneHistory()
    const view = this.forwardViews.pop()
    if (!view) return
    this.backViews.push(this.captureView()); this.restoreView(view)
  }

  private mediaDimensions(n: Node) {
    if (n.kind !== 'file' || !n.entry || !['image', 'video'].includes(n.entry.fileType ?? '')) return null
    return n.mediaSize?.revision === entryRevision(n.entry) ? n.mediaSize : this.thumbs.peek(n.entry)
  }

  private visibleRect(n: Node, frame: MediaRect) {
    const size = this.mediaDimensions(n)
    return size ? mediaBounds(frame, size.width, size.height) : frame
  }

  private focusDestination(n: Node, preferredSize: number) {
    const dir = n.parent!, box = frameBox(n)
    const rect = this.visibleRect(n, { x: box.x, y: box.y, w: box.width, h: box.height })
    const area = focusArea(this.VW, this.VH - this.bottomInset, n.kind === 'file' ? 22 : 0)
    const fit = this.fitView(dir)
    const fitted = { x: (rect.x - fit.ox) * fit.z + this.VW / 2, y: (rect.y - fit.oy) * fit.z + this.VH / 2, w: rect.w * fit.z, h: rect.h * fit.z }
    if (Math.max(fitted.w, fitted.h) >= preferredSize && withinFocusArea(fitted, area)) return fit
    return focusCamera(rect, area, this.VW, this.VH, preferredSize)
  }

  /** 保留可读的目录全景，否则聚焦可见内容，长图与文件名也完整留在视口内。 */
  private focusFile(file: Node) {
    this.navigateTo(file.parent!, this.focusDestination(file, FOCUS_PX))
  }

  /**
   * 路径跳转：从根开始逐级加载，穿过自动分组，最后飞过去。
   * 返回 null 表示成功，否则是给用户看的原因。
   */
  async reveal(target: string): Promise<string | null> {
    const node = await this.walkTo(target)
    if (typeof node === 'string') return node
    if (!node) return null
    if (node.kind === 'file') {
      // A path can reach a picture before it has ever been drawn. Resolve its
      // thumbnail dimensions first, so the initial jump uses the visible image.
      if (node.entry && ['image', 'video'].includes(node.entry.fileType ?? '') && !this.mediaDimensions(node)) {
        const root = this.root, revision = entryRevision(node.entry)
        const [size] = await this.thumbs.prepare([node.entry])
        if (this.disposed || this.root !== root || !this.attached(node)) return null
        if (size && entryRevision(node.entry) === revision) node.mediaSize = { revision, ...size }
      }
      this.focusFile(node); this.select(node)
    }
    else this.navigateTo(node)
    return null
  }

  /** 从根开始逐级加载，穿过自动分组，找到 target 对应的节点；失败返回原因 */
  private async walkTo(target: string): Promise<Node | string | null> {
    const root = this.root
    if (!root) return '还没有打开素材库'
    if (!under(root.entry!.path, target)) return '不在当前素材库内'
    let node = root
    while (node.entry?.path !== target) {
      node.opened = true
      if (!(await this.load(node))) return `无法读取「${node.name}」`
      if (this.root !== root) return null                     // 期间换了素材库
      const next = node.children!.find(c => c.entry ? under(c.entry.path, target) : c.items!.some(e => under(e.path, target)))
      if (!next) return '画布里没有这一项（可能是隐藏文件）'
      node = next
    }
    return node
  }

  /** 节点当前的屏幕矩形（按相机算，不依赖这一帧有没有画它） */
  private screenRect(n: Node) {
    const c = this.camInFrame(this.cam, n)
    return { x: (n.originX - c.ox) * c.z + this.VW / 2, y: (n.originY - c.oy) * c.z + this.VH / 2, w: n.width * c.z, h: n.height * c.z }
  }

  rectOf(path: string): ScreenRect | null {
    const n = this.root?.entry?.path === path ? this.root : this.findLoaded(path)
    if (!n) return null
    const frame = this.screenRect(n)
    if (this.mediaDimensions(n)) {
      const image = this.visibleRect(n, frame)
      return { ...image, kind: n.kind, expanded: n.expanded, labelY: mediaCaption(image).y }
    }
    return { ...frame, kind: n.kind, expanded: n.expanded }
  }

  /** 让节点完整可见并达到目标长边；已经满足就不动。 */
  private focusNode(n: Node, minPx: number) {
    const r = this.visibleRect(n, this.screenRect(n))
    const area = focusArea(this.VW, this.VH - this.bottomInset, n.kind === 'file' ? 22 : 0)
    if (Math.max(r.w, r.h) >= minPx && withinFocusArea(r, area)) return
    const dir = n.parent
    if (!dir) { this.flyTo(n); return }
    this.flyTo(dir, this.focusDestination(n, minPx))
  }

  /** 新建完成：刷新目录，把新文件夹带到眼前并高亮 */
  async afterCreate(parentDir: string, newPath: string) {
    await this.refresh([parentDir])
    const n = await this.walkTo(newPath)
    if (!n || typeof n === 'string') return
    n.flashAt = now()
    this.select(n)
    this.focusNode(n, 150)
  }

  /** 重命名完成：刷新所在目录并高亮 */
  async afterRename(parentDir: string, newPath: string) {
    await this.refresh([parentDir])
    const n = this.findLoaded(newPath)
    if (n) { n.flashAt = now(); if (n.kind === 'file') this.select(n) }
  }

  /** 按路径预览文件 */
  previewPath(path: string) {
    const n = this.findLoaded(path)
    if (n) { this.select(n); this.openPreview(n) }
  }

  /** 当前铺满视口的真实目录（相机锚点，穿过自动分组），给快捷键新建文件夹用 */
  currentDir(): Entry | null {
    if (!this.root) return null
    const path = this.currentPath()
    const a = [...path].reverse().find(n => n.kind === 'dir')!
    return (a.virtual ? a.realDir : a)?.entry ?? this.root.entry
  }
  flyToId(id: number) {
    if (!this.root) return
    const n = [this.root, ...this.currentPath(), ...(this.root.children ?? [])].find(n => n.id === id)
    if (n) this.navigateTo(n)
  }
  overview() {
    if (!this.root) return
    this.navigateTo(this.root)
  }
  fitCurrent() {
    if (!this.root) return
    this.flyTo(this.currentPath().at(-1)!)
  }
  zoomBy(factor: number) {
    if (!this.root || !Number.isFinite(factor) || factor <= 0) return
    const target = this.fly ? { anchor: this.fly.node, ...this.fly.to } : this.cam
    this.flyTo(target.anchor, { ox: target.ox, oy: target.oy, z: target.z * factor })
  }
  clearSelection() { this.select(null) }
  up() {
    if (!this.root) return
    const path = this.currentPath()
    this.navigateTo(path.length > 1 ? path[path.length - 2] : this.root)
  }
  private stepFly() {
    const fly = this.fly
    if (!fly) return
    const k = Math.min(1, (now() - fly.t0) / fly.dur)
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
    const cam = this.cam
    cam.anchor = fly.node
    cam.ox = fly.from.ox + (fly.to.ox - fly.from.ox) * e
    cam.oy = fly.from.oy + (fly.to.oy - fly.from.oy) * e
    cam.z = Math.exp(Math.log(fly.from.z) + (Math.log(fly.to.z) - Math.log(fly.from.z)) * e)
    this.ensureLoaded(fly.node)
    if (k >= 1) {
      this.fly = null
      if (this.pendingFocus === fly.node) { this.focus = fly.node; this.pendingFocus = null; this.cb.onFocus(fly.node.entry) }
    }
    this.normalize()
    this.cameraInput()
    if (k >= 1) this.publishNavigation()
  }

  // ---------- 选中与预览 ----------
  private select(node: Node | null) {
    this.selected = node
    this.cb.onSelect(node?.entry ? (node.kind === 'dir' && node.state === 'loaded' ? { ...node.entry, childCount: node.childCount } : node.entry) : null)
  }
  /** 打开预览：列表是同一目录（或同一分组）下的所有文件 */
  openPreview(node: Node | null = this.selected) {
    if (!node) return
    if (node.kind === 'dir') { node.opened = true; this.ensureLoaded(node); this.navigateTo(node); return }
    if (!node.parent?.children) return
    if (isTextual(node.fileType)) { this.focusText(node); return }
    const files = node.parent.children.filter(c => c.kind === 'file')
    this.cb.onOpen(files.map(f => f.entry!), files.indexOf(node))
  }
  /** 预览切换或主动查看详情时，只更新选中，不移动视野。 */
  selectEntry(entry: Entry) {
    const node = this.findLoaded(entry.path)
    if (node) this.select(node)
  }

  private hitTop(x: number, y: number) {
    return this.drawnStack.findLast(d => x >= d.sx && x <= d.sx + d.sw && y >= d.sy && y <= d.sy + d.sh) ?? null
  }
  private hitHeaderAction(x: number, y: number) {
    const top = this.hitTop(x, y)
    // Compute from the current pointer, so a quick click also works before the hover frame.
    if (!top || top.node.kind !== 'dir' || top.node.virtual || top.node.ignored) return null
    const rect = this.drawnDirs.findLast(d => d.node === top.node)
    if (!rect) return null
    const header = folderHeader({ x: rect.sx, y: rect.sy, w: rect.sw, h: rect.sh }, this.VW)
    const action = header?.actions.find(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h)
    return action ? { ...action, node: top.node } : null
  }
  private hitFile(x: number, y: number) {
    const top = this.hitTop(x, y)
    return top?.node.kind === 'file' ? this.drawnFiles.findLast(d => d.node === top.node) ?? top : null
  }
  private hitDir(x: number, y: number) {
    const top = this.hitTop(x, y)
    return top ? this.drawnDirs.findLast(d => CanvasEngine.contains(d.node, top.node)) ?? null : null
  }

  // ---------- 交互 ----------
  private zoomAt(mx: number, my: number, f: number) {
    const cam = this.cam, VW = this.VW, VH = this.VH
    const px = cam.ox + (mx - VW / 2) / cam.z, py = cam.oy + (my - VH / 2) / cam.z
    cam.z *= f
    cam.ox = px - (mx - VW / 2) / cam.z; cam.oy = py - (my - VH / 2) / cam.z
    this.normalize()
  }

  /**
   * 滚轮事件来自触控板还是鼠标。浏览器不直接告诉我们，按特征猜：
   * 触控板有横向分量、小数步长、wheelDelta 不是 120 的倍数。手势中途不切换（300ms 内见过触控板特征就算触控板）。
   */
  private isTrackpad(e: WheelEvent) {
    if (this.wheelMode !== 'auto') return this.wheelMode === 'trackpad'
    const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
    const pad = e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || (!!wd && wd % 120 !== 0))
    const t = now()
    if (pad) this.lastPadAt = t
    return t - this.lastPadAt < 300
  }

  /**
   * 滚轮 / 触控板。聚焦阅读的编辑器也会把它不处理的滚动转发到这里。
   * 指针在"真实代码"那一层的格子上时，竖向滚动先滚文件，滚到头才交还给画布（同一次手势内不交还）。
   */
  wheel(e: WheelEvent, x: number, y: number) {
    if (!this.root) return
    this.fly = null
    {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        const h = this.hitFile(x, y)
        const t = now()
        if (h && isTextual(h.node.fileType) && h.sw >= CODE_PX && h.node.textVisible) {
          const n = h.node
          const lineH = (h.sw / CODE_FS) * 1.45
          const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
          const doc = this.texts.get(n.entry!)
          const total = doc instanceof TextDoc ? doc.lines.length : 0
          const max = Math.max(0, total - n.textVisible + 2)
          const before = n.scroll
          n.scroll = Math.min(max, Math.max(0, n.scroll + dy / lineH))
          const latched = this.wheelLatch?.node === n && t < this.wheelLatch.until
          if (n.scroll !== before || latched) { this.wheelLatch = { node: n, until: t + WHEEL_LATCH_MS }; return }
        }
      }
      if (e.ctrlKey) {
        // 触控板捏合（浏览器把它报成 ctrl + 滚轮）
        this.zoomAt(x, y, Math.exp(-e.deltaY * 0.01))
      } else if (this.isTrackpad(e) && !e.metaKey) {
        // 触控板双指滑动：平移
        this.cam.ox += e.deltaX / this.cam.z; this.cam.oy += e.deltaY / this.cam.z; this.normalize()
      } else {
        // 鼠标滚轮（或按住 ⌘ 滚动）：缩放
        this.zoomAt(x, y, Math.exp(-e.deltaY * 0.0018))
      }
    }
    this.cameraInput()
  }

  private bindInput() {
    const canvas = this.canvas
    const pointers = new Map<number, { x: number; y: number }>()
    // pan：按在空白处（或按着空格）平移；press：按在文件或文件夹把手上，还没决定是点击还是拖
    let pan = false, press: Node | null = null, lastPinch = 0, moved = 0
    let actionPress: { node: Node; action: FolderAction } | null = null
    let lpTimer = 0                                            // 长按拿起文件夹
    let lastClick: { t: number; x: number; y: number } | null = null
    const clearHold = () => { clearTimeout(lpTimer); lpTimer = 0; this.hold = null }
    const rel = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts)
      this.disposers.push(() => t.removeEventListener(type, fn as EventListener, opts))
    }
    const setCursor = () => {
      canvas.classList.toggle('dragging', pan && pointers.size > 0)
      canvas.classList.toggle('space', this.spaceHeld)
      canvas.classList.toggle('moving', !!this.drag || !!this.layoutEditor.gesture)
      canvas.classList.toggle('layout-moving', !!this.layoutEditor.gesture && !this.layoutEditor.gesture.resize)
      const axis = !this.spaceHeld && this.layoutEditor.active
        ? this.layoutEditor.gesture?.resize || (this.mouse && this.resizeHandleAt(this.mouse.x, this.mouse.y)?.axis) : null
      for (const direction of ['width', 'height', 'both']) canvas.classList.toggle(`resizing-${direction}`, axis === direction)
      const action = !this.spaceHeld && this.mouse ? this.hitHeaderAction(this.mouse.x, this.mouse.y) : null
      const folder = !this.spaceHeld && !action && this.mouse ? this.hitDirHandle(this.mouse.x, this.mouse.y) : null
      canvas.classList.toggle('folder-grab', !!folder?.parent && !this.layoutEditor.interacting && !axis)
      canvas.classList.toggle('header-action', !!action && !this.layoutEditor.interacting)
      canvas.title = action?.action === 'arrange' ? '选择整理方式，只改变画布位置；可撤销' : action ? '文件夹快捷菜单'
        : folder?.parent ? (folder.virtual ? '拖动月份分组，只改变画布位置；双击查看内容' : '拖动标题栏或边框，移动整个文件夹；空格拖动平移画布')
        : this.mouse ? this.hitFile(this.mouse.x, this.mouse.y)?.node.name ?? '' : ''
    }

    on(canvas, 'pointerdown', e => {
      if (!this.root || e.button !== 0 || this.layoutEditor.busy) return
      if (this.focus) this.unfocus()
      try { canvas.setPointerCapture(e.pointerId) } catch { /* 指针已失效 */ }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 1) {
        moved = 0; this.fly = null
        const { x, y } = rel(e)
        const resize = !this.spaceHeld && this.layoutEditor.active ? this.resizeHandleAt(x, y) : null
        actionPress = !this.spaceHeld && !resize ? this.hitHeaderAction(x, y) : null
        if (actionPress) {
          this.select(actionPress.node); press = null; pan = false; lastClick = null
          this.mouse = { x, y }; setCursor(); return
        }
        const f = this.spaceHeld ? null : this.hitFile(x, y)
        const d = this.spaceHeld || (f && Math.max(f.sw, f.sh) >= DRAG_MIN_PX) ? null : this.hitDirHandle(x, y)
        if (resize) { press = resize.node; pan = false }
        else if (f && Math.max(f.sw, f.sh) >= DRAG_MIN_PX) { press = f.node; pan = false }
        else if (d) { press = d; pan = false }
        else {
          press = null; pan = true
          // 按在文件夹框内空白处：马上移动是平移，按住不动一会儿就拿起这个文件夹
          const body = this.spaceHeld ? null : this.hitDirBody(x, y)
          if (body && !this.layoutEditor.active) {
            this.hold = { x, y, t0: now() }
            lpTimer = window.setTimeout(() => {
              this.hold = null
              if (pointers.size !== 1 || !pan || moved >= DRAG_START_PX) return
              pan = false; press = body; this.startDrag(body)
              this.drag!.clientX = e.clientX; this.drag!.clientY = e.clientY
              moved = DRAG_START_PX                               // 已经在拖了，松手不算点击
              setCursor()
            }, LONG_PRESS_MS)
          }
        }
        if (press && this.layoutEditor.active) {
          this.select(press)
          this.cam = this.camInFrame(this.cam, press.parent ?? press)
          const z = this.cam.z
          if (!this.layoutEditor.begin(press, resize?.axis ?? false, x, y, z)) { press = null; pan = true }
        }
        this.mouse = { x, y }
      }
      if (pointers.size === 2) {
        // 第二根手指：放弃拖动，转成捏合
        clearHold(); this.cancelDrag(); this.layoutEditor.cancel(); press = null; actionPress = null; pan = false
        const [a, b] = [...pointers.values()]; lastPinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
      setCursor()
    })
    on(canvas, 'pointermove', e => {
      this.mouse = rel(e)
      setCursor()
      const p = pointers.get(e.pointerId); if (!p) return
      const dx = e.clientX - p.x, dy = e.clientY - p.y
      p.x = e.clientX; p.y = e.clientY
      const cam = this.cam
      if (actionPress) { moved += Math.abs(dx) + Math.abs(dy); return }
      if (pointers.size === 1 && press) {
        moved += Math.abs(dx) + Math.abs(dy)
        if (this.layoutEditor.active) { this.layoutEditor.move(this.mouse.x, this.mouse.y); setCursor(); return }
        if (!this.drag && moved > DRAG_START_PX) { this.startDrag(press); setCursor() }
        if (this.drag) { this.drag.clientX = e.clientX; this.drag.clientY = e.clientY }
      } else if (pointers.size === 1 && pan) {
        moved += Math.abs(dx) + Math.abs(dy)
        if (moved >= DRAG_START_PX) clearHold()
        if (this.spaceHeld) this.spaceUsed = true
        cam.ox -= dx / cam.z; cam.oy -= dy / cam.z; this.normalize(); this.cameraInput()
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        const m = rel({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 })
        if (lastPinch > 0) this.zoomAt(m.x, m.y, d / lastPinch)
        lastPinch = d
        cam.ox -= dx / 2 / cam.z; cam.oy -= dy / 2 / cam.z; this.normalize(); this.cameraInput()
      }
    })
    const endPointer = (e: PointerEvent) => {
      const single = pointers.size === 1
      pointers.delete(e.pointerId)
      lastPinch = 0
      clearHold()
      if (actionPress) {
        const pressed = actionPress, { x, y } = rel(e), hit = this.hitHeaderAction(x, y)
        actionPress = null; lastClick = null; press = null; pan = false; setCursor()
        if (single && e.type === 'pointerup' && moved < DRAG_START_PX && hit?.node === pressed.node && hit.action === pressed.action) {
          if (hit.action === 'arrange') {
            if (this.cb.onArrangeMenu) this.cb.onArrangeMenu({ x: e.clientX, y: e.clientY, dir: hit.node.entry! })
            else void this.arrangeFolder(hit.node.entry!.path)
          }
          else this.cb.onContextMenu({ x: e.clientX, y: e.clientY, target: hit.node.entry!, dir: hit.node.entry!, isRoot: hit.node === this.root })
        }
        return
      }
      const layoutMoved = this.layoutEditor.gesture?.moved
      if (this.layoutEditor.gesture) void this.layoutEditor.end(e.type !== 'pointerup')
      if (layoutMoved) { lastClick = null; pan = false; press = null; setCursor(); return }
      if (this.drag) {
        if (e.type === 'pointerup') this.drop(); else this.cancelDrag()
        lastClick = null
      } else if (single && moved < DRAG_START_PX && e.type === 'pointerup') {
        const { x, y } = rel(e), t = now()
        if (lastClick && t - lastClick.t < DBL_MS && Math.hypot(x - lastClick.x, y - lastClick.y) < DBL_PX) {
          // 双击：两次都是没移动的点击才算。不用浏览器的 dblclick，它在拖动后也会触发
          lastClick = null
          this.doubleClick(x, y)
        } else {
          lastClick = { t, x, y }
          // File cards and folder headers select; group whitespace remains a pan surface.
          const folder = this.hitDirHandle(x, y)
          const hit = press ? { node: press, sw: DRAG_MIN_PX } : this.hitFile(x, y) ?? (folder ? { node: folder, sw: DRAG_MIN_PX } : null)
          this.select(hit && hit.sw >= 12 ? hit.node : null)
        }
      } else lastClick = null
      if (pointers.size === 0) { pan = false; press = null }
      setCursor()
    }
    on(canvas, 'pointerup', endPointer)
    on(canvas, 'pointercancel', endPointer)
    on(canvas, 'pointerleave', () => { if (!this.drag) this.mouse = null; setCursor() })

    on(canvas, 'wheel', e => {
      if (!this.root) return
      e.preventDefault()
      if (this.layoutEditor.interacting) return
      const { x, y } = rel(e)
      this.wheel(e, x, y)
    }, { passive: false })


    on(canvas, 'contextmenu', e => {
      if (!this.root || this.drag || this.layoutEditor.interacting) return
      e.preventDefault()
      const { x, y } = rel(e)
      const f = this.hitFile(x, y)
      let target: Node | null, dir: Node
      if (f && f.sw >= 12) { target = f.node; dir = f.node.realDir! ; this.select(f.node) }
      else {
        const d = this.hitDir(x, y)
        // Whitespace belongs to a directory for paste/create, but isn't the
        // directory card itself. Only headers, borders and collapsed cards select.
        const handle = this.hitDirHandle(x, y, true)
        const n = handle ?? d?.node ?? this.root
        target = handle && !handle.virtual ? handle : null
        dir = n.virtual ? n.realDir! : n
        this.select(target)
      }
      this.cb.onContextMenu({ x: e.clientX, y: e.clientY, target: target?.entry ?? null, dir: dir.entry!, isRoot: target === this.root })
    })


    on(window, 'keydown', e => {
      if (!this.keyboardEnabled || !this.root) return
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]')) return
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as HTMLElement)?.closest?.('button')) return
      if (((e.metaKey || e.ctrlKey) && ['[', ']'].includes(e.key)) || (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key))) {
        e.preventDefault()
        if (e.key === '[' || e.key === 'ArrowLeft') this.back(); else this.forward()
        return
      }
      if ((e.metaKey || e.ctrlKey) && ['0', '-', '=', '+'].includes(e.key)) {
        e.preventDefault()
        if (e.key === '0') this.overview()
        else this.zoomBy(e.key === '-' ? 1 / 1.5 : 1.5)
        return
      }
      if (e.key === 'Escape') {
        actionPress = null
        if (this.layoutEditor.gesture) { this.layoutEditor.cancel(); press = null; pan = false; setCursor() }
        else if (this.drag) { this.cancelDragAndReturn(); press = null; setCursor() }
        else if (this.focus) this.closeReader()
        else if (this.selected) this.select(null); else this.up()
      } else if (e.key === ' ' && this.drag) {
        // 拖动中按空格：立刻飞进指针下的文件夹，不用等
        e.preventDefault()
        if (!e.repeat) this.springNow()
      } else if (e.key === ' ') {
        // 空格：按住拖动是平移；单按一下（没拖）松开时预览
        e.preventDefault()
        if (!e.repeat) { this.spaceHeld = true; this.spaceUsed = false; setCursor() }
      } else if (e.key === 'Enter') { if (this.selected) { e.preventDefault(); this.openPreview() } }
    })
    on(window, 'keyup', e => {
      if (e.key !== ' ' || !this.spaceHeld) return
      this.spaceHeld = false; setCursor()
      if (!this.spaceUsed && this.keyboardEnabled && this.selected) this.openPreview()
    })
    on(window, 'blur', () => { this.spaceHeld = false; clearHold(); this.cancelDrag(); this.layoutEditor.cancel(); pointers.clear(); press = null; actionPress = null; pan = false; setCursor() })
  }

  private hitLabel(x: number, y: number) {
    return this.drawnLabels.find(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) ?? null
  }

  /** 双击文件预览，双击文件夹飞进去 */
  private doubleClick(x: number, y: number) {
    if (!this.root) return
    const f = this.hitFile(x, y)
    if (f && f.sw >= 12) {
      const label = this.hitLabel(x, y)
      if (label?.node === f.node) f.node.scroll = Math.max(0, label.line - 3)
      this.select(f.node); this.openPreview(f.node); return
    }
    const d = this.hitDir(x, y)
    if (d) { if (d.node.ignored) { d.node.opened = true; this.ensureLoaded(d.node) } this.navigateTo(d.node) }
  }

  folderSize(path: string) {
    const n = this.root?.entry?.path === path ? this.root : this.findLoaded(path)
    if (!n || n.kind !== 'dir' || n.virtual) return null
    const min = contentMinimum(n)
    return { width: n.width * n.s, height: n.height * n.s, minWidth: min.width * n.s, minHeight: min.height * n.s, ready: n.state === 'loaded' }
  }

  async resizeFolder(path: string, width: number, height: number) {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.kind !== 'dir' || n.virtual || this.layoutEditor.interacting) return
    if (!(await this.load(n)) || root !== this.root || !this.attached(n)) return
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「自由摆放」即可调整尺寸。'); return }
    this.cam = this.camInFrame(this.cam, n.parent ?? n)
    await this.layoutEditor.resize(n, width, height)
  }

  async compactFolder(path: string) {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.kind !== 'dir' || n.virtual || this.layoutEditor.interacting) return
    if (!(await this.load(n)) || root !== this.root || !this.attached(n) || this.layoutEditor.interacting) return
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「自由摆放」即可调整容器。'); return }
    const min = contentMinimum(n)
    this.cam = this.camInFrame(this.cam, n.parent ?? n)
    await this.layoutEditor.resize(n, min.width * n.s, min.height * n.s)
  }

  /** 一键整理: reorder this folder's direct children only. Resolves true when the new layout was saved. */
  async arrangeFolder(path: string, mode: ArrangeMode = 'compact') {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.kind !== 'dir' || n.virtual || this.layoutEditor.interacting) return false
    if (!(await this.load(n)) || root !== this.root || !this.attached(n) || this.layoutEditor.interacting) return false
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「摆放」即可整理布局。'); return false }
    this.cam = this.camInFrame(this.cam, n.parent ?? n)
    // Reserve a readable name band at the current zoom without resizing any child.
    const scale = this.screenRect(n).w / n.width
    return this.layoutEditor.arrange(n, Math.max(HEAD, (FOLDER_HEADER_HEIGHT + 12) / scale), Math.max(GAP, 26 / scale), arrangeGroups(n.children ?? [], mode))
  }

  async galleryFolder(path: string) {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.virtual || n.kind !== 'dir' || this.galleryPreparing || this.layoutEditor.interacting) return
    if (!(await this.load(n)) || root !== this.root || !this.attached(n) || this.layoutEditor.interacting) return
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「自由摆放」即可排列图片墙。'); return }
    const files = n.children!.filter(c => c.kind === 'file')
    if (!files.length) { this.cb.onNotice('进入含有图片或视频的目录后，可以排列图片墙。'); return }
    const revision = n.layoutSnapshot.revision, children = n.children
    this.galleryPreparing = true
    try {
      const media = files.filter(c => c.fileType === 'image' || c.fileType === 'video')
      const previews = await this.thumbs.prepare(media.map(c => c.entry!))
      if (root !== this.root || this.disposed || !this.attached(n)) return
      if (this.layoutEditor.interacting || !this.layoutEditor.active || n.children !== children || n.layoutSnapshot.revision !== revision) {
        this.cb.onNotice('目录或布局已变化，请重新排列图片墙。'); return
      }
      const ratios = new Map(media.map((c, i) => [c, previews[i] ? previews[i]!.width / previews[i]!.height : 4 / 3]))
      this.cam = this.camInFrame(this.cam, n.parent ?? n)
      const scale = this.screenRect(n).w / n.width
      const top = Math.max(HEAD, (FOLDER_HEADER_HEIGHT + 18) / scale,
        ...n.children!.filter(c => c.kind === 'dir').map(c => { const box = frameBox(c); return box.y + box.height + 28 - n.originY }))
      await this.layoutEditor.gallery(n, files, planGallery(files.map(c => ratios.get(c) ?? 4 / 3), n.width, top, Math.max(H0, n.height)))
    } finally { this.galleryPreparing = false }
  }

  private resizeHandles() {
    const n = this.selected
    if (!n || n.kind !== 'dir' || n.state !== 'loaded') return []
    const r = this.screenRect(n)
    return [
      { node: n, axis: 'both' as ResizeAxis, x: r.x + r.w, y: r.y + r.h },
      { node: n, axis: 'width' as ResizeAxis, x: r.x + r.w, y: r.y + r.h / 2 },
      { node: n, axis: 'height' as ResizeAxis, x: r.x + r.w / 2, y: r.y + r.h },
    ]
  }

  private resizeHandleAt(x: number, y: number) {
    return this.resizeHandles().find(h => Math.abs(x - h.x) <= 14 && Math.abs(y - h.y) <= 14) ?? null
  }

  private drawLayoutHandles() {
    if (!this.layoutEditor.active) return
    const { ctx } = this
    ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = '#b9d1c6'; ctx.strokeStyle = '#19332e'; ctx.lineWidth = 1.5
    for (const h of this.resizeHandles()) {
      const w = h.axis === 'height' ? 16 : 9, height = h.axis === 'width' ? 16 : 9
      this.roundRect(h.x - w / 2, h.y - height / 2, w, height, 3); ctx.fill(); ctx.stroke()
    }
    ctx.restore()
  }

  // ---------- 拖文件 ----------
  private startDrag(node: Node) {
    this.select(node)
    this.drag = { node, target: null, reason: '', via: '', home: { ...this.cam }, hover: null, hoverSince: 0, hoverX: 0, hoverY: 0, edgeSince: Infinity, crumbEl: null, clientX: 0, clientY: 0 }
  }

  /**
   * 文件夹的「把手」：收起状态下整个框都能按住拖；展开后拖标题栏或边框，框内空白处留给平移。
   * 根目录不能拖；自动分组只在自由摆放中调整视图位置。
   */
  private hitDirHandle(x: number, y: number, includeRoot = false): Node | null {
    const top = this.hitTop(x, y)
    // Include a small band outside the frame; an overlapping foreground node still wins.
    const edge = this.drawnDirs.findLast(d => {
      const n = d.node
      if (!n.parent || (n.virtual && !this.layoutEditor.active) || d.sw < DRAG_MIN_PX || (top && !CanvasEngine.contains(top.node, n))) return false
      if (top && top.node !== n && top.sh <= FOLDER_HEADER_HEIGHT) return false
      return x >= d.sx - 6 && x <= d.sx + d.sw + 6 && y >= d.sy - 6 && y <= d.sy + d.sh + 6
        && (Math.abs(x - d.sx) <= 6 || Math.abs(x - d.sx - d.sw) <= 6 || Math.abs(y - d.sy) <= 6 || Math.abs(y - d.sy - d.sh) <= 6)
    })
    if (edge) return edge.node
    const best = this.hitDir(x, y)
    if (!best || best.sw < DRAG_MIN_PX) return null
    const n = best.node
    if ((!n.parent && !this.layoutEditor.active && !includeRoot) || (n.virtual && !this.layoutEditor.active)) return null
    if (!n.expanded) return n
    const head = Math.min(FOLDER_HEADER_HEIGHT, best.sh / 3)
    return y <= best.sy + head ? n : null
  }

  /** 长按拿起的文件夹：指针下最小的文件夹框（根目录、自动分组、太小的都不行） */
  private hitDirBody(x: number, y: number): Node | null {
    const d = this.hitDir(x, y)
    const n = d?.node
    return n && n.parent && !n.virtual && d!.sw >= DRAG_MIN_PX ? n : null
  }

  /** a 是否是 b 自己或祖先 */
  private static contains(a: Node, b: Node | null) {
    for (let x = b; x; x = x.parent) if (x === a) return true
    return false
  }

  private springNow() {
    const d = this.drag
    if (!d?.hover || CanvasEngine.contains(d.node, d.hover)) return
    this.flyTo(d.hover)
    d.hoverSince = Infinity
  }

  private cancelDrag() {
    if (!this.drag) return
    this.drag.crumbEl?.classList.remove('drop-hover')
    this.drag = null
    this.canvas.classList.remove('moving')
  }

  private drop() {
    const d = this.drag
    this.cancelDrag()
    if (!d) return
    if (d.target?.entry && d.node.entry) this.cb.onMove(d.node.entry, d.target.entry)
    else if (d.reason) this.cb.onNotice(`没有移动：${d.reason}`)
  }

  /** Esc：取消拖动，画面飞回开始拖的地方 */
  private cancelDragAndReturn() {
    const d = this.drag
    this.cancelDrag()
    if (d) this.flyTo(d.home.anchor, { ox: d.home.ox, oy: d.home.oy, z: d.home.z })
  }

  /** 飞到某一项并高亮（提示条上的「查看」） */
  async showPath(path: string) {
    const n = await this.walkTo(path)
    if (!n || typeof n === 'string') { if (typeof n === 'string') this.cb.onNotice(n); return }
    if (n.kind === 'file') this.select(n)
    n.flashAt = now()
    this.focusNode(n, 240)
  }

  /** 每帧更新：落点、悬停自动飞入、边缘平移 */
  private stepDrag() {
    const d = this.drag, m = this.mouse
    if (!d || !m) return
    const t = now()
    const src = d.node.realDir

    // 顶部面包屑：悬停飞回那一级，也可以直接放进去
    const el = document.elementFromPoint(d.clientX, d.clientY) as HTMLElement | null
    const crumbEl = el?.closest?.('[data-crumb-id]') as HTMLElement | null
    if (crumbEl !== d.crumbEl) { d.crumbEl?.classList.remove('drop-hover'); crumbEl?.classList.add('drop-hover'); d.crumbEl = crumbEl }
    let hover: Node | null = null
    if (crumbEl) hover = this.currentPath().find(n => n.id === Number(crumbEl.dataset.crumbId)) ?? null
    else {
      // 画布上指针下最小的文件夹框
      let best: Hit | null = null
      for (const h of this.drawnDirs) if (m.x >= h.sx && m.x <= h.sx + h.sw && m.y >= h.sy && m.y <= h.sy + h.sh) if (!best || h.sw < best.sw) best = h
      hover = best?.node ?? null
    }

    // 落点：穿过自动分组到真实目录；不能是原来的目录，文件夹不能放进自己里面
    let target: Node | null = hover
    while (target?.virtual) target = target.parent
    if (target === d.node) target = null                    // 还停在被拖的文件夹自己上面
    const bucket = hover?.virtual ? hover : null             // 自动分组只是视图，要说清楚会放到哪
    d.reason = ''; d.via = ''
    if (target && target === src) {
      d.reason = bucket
        ? `「${bucket.name}」是自动分组，不是真实文件夹；「${d.node.name}」已经在「${target.name}」里了`
        : `「${d.node.name}」已经在「${target.name}」里了`
    } else if (target && CanvasEngine.contains(d.node, target)) {
      d.reason = `不能把「${d.node.name}」放进它自己里面`
    } else if (target && bucket) {
      d.via = `（「${bucket.name}」是自动分组）`
    }
    d.target = target && !d.reason ? target : null

    // 悬停自动飞入：只对收起的文件夹和面包屑，并且指针要基本停住。展开的文件夹能看到内容，直接放就行
    const springable = !!hover && !CanvasEngine.contains(d.node, hover) && (!!crumbEl || !hover.expanded)
    const drift = Math.hypot(m.x - d.hoverX, m.y - d.hoverY)
    if (hover !== d.hover || this.fly || drift > SPRING_STILL_PX) {
      d.hover = hover; d.hoverSince = springable ? t : Infinity; d.hoverX = m.x; d.hoverY = m.y
    } else if (springable && t - d.hoverSince > SPRING_MS) {
      this.springNow()
    }

    // 边缘自动平移：停在边缘一小会儿才开始，越靠边越快（在面包屑上时不往上滚）
    const edge = (p: number, size: number) => p < EDGE_PX ? -(1 - p / EDGE_PX) : p > size - EDGE_PX ? (1 - (size - p) / EDGE_PX) : 0
    const vx = edge(m.x, this.VW), vy = crumbEl ? 0 : edge(m.y, this.VH)
    if (!vx && !vy) d.edgeSince = Infinity
    else if (!isFinite(d.edgeSince)) d.edgeSince = t
    else if (!this.fly && t - d.edgeSince > EDGE_DELAY_MS) {
      this.cam.ox += vx * 16 / this.cam.z; this.cam.oy += vy * 16 / this.cam.z; this.normalize()
    }
  }

  /** 落点的路径，只留最后三级：…/品牌宣传片/成片 */
  private pathLabel(n: Node) {
    const names = this.ancestors(n).filter(a => !a.virtual).map(a => a.name)
    return (names.length > 3 ? '…/' : '') + names.slice(-3).join('/')
  }

  /** 拖动中的覆盖层：目标框高亮、悬停计时、跟手的缩略图和提示 */
  private drawDrag() {
    const d = this.drag, m = this.mouse
    if (!d || !m) return
    const { ctx } = this
    ctx.save(); ctx.globalAlpha = 1
    const th = d.target && this.drawnDirs.find(h => h.node === d.target)
    if (th) {
      const [x, y, w, h] = this.clampRect(th.sx, th.sy, th.sw, th.sh)
      ctx.fillStyle = 'rgba(224,165,74,.08)'; this.roundRect(x, y, w, h, 10); ctx.fill()
      ctx.strokeStyle = DISK; ctx.lineWidth = 2; ctx.stroke()
    }
    // 跟手的缩略图
    const gw = 132, gh = 92, gx = m.x + 16, gy = m.y + 12
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6
    ctx.fillStyle = '#242a34'; this.roundRect(gx, gy, gw, gh, 8); ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.save(); this.roundRect(gx, gy, gw, gh, 8); ctx.clip()
    const img = d.node.kind === 'file' ? this.thumbs.get(d.node.entry!) : null
    if (d.node.kind === 'dir') {
      // 文件夹：标题 + 条目数 + 内部小格子
      ctx.fillStyle = '#212630'; ctx.fillRect(gx, gy, gw, gh)
      ctx.fillStyle = '#e6e9ee'; ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'
      ctx.fillText(this.fitText(d.node.name, gw - 44), gx + 8, gy + 7)
      ctx.fillStyle = '#8b94a3'; ctx.font = `11px ${MONO}`; ctx.textAlign = 'right'
      ctx.fillText(String(d.node.childCount), gx + gw - 8, gy + 8)
      ctx.fillStyle = '#3b4250'
      const n = Math.min(12, d.node.childCount)
      for (let i = 0; i < n; i++) ctx.fillRect(gx + 8 + (i % 4) * 30, gy + 28 + Math.floor(i / 4) * 20, 26, 16)
    } else if (img) {
      const k = Math.min(gw / img.width, gh / img.height), w = img.width * k, h = img.height * k
      ctx.drawImage(img, gx + (gw - w) / 2, gy + (gh - h) / 2, w, h)
    } else {
      ctx.fillStyle = TYPE_COLOR[d.node.fileType]; this.roundRect(gx + gw / 2 - 16, gy + gh / 2 - 16, 32, 32, 6); ctx.fill()
    }
    ctx.restore()
    ctx.strokeStyle = DISK; ctx.lineWidth = 1.5; this.roundRect(gx, gy, gw, gh, 8); ctx.stroke()
    // 提示条
    const label = d.target ? `移动到 ${this.pathLabel(d.target)}${d.via}` : d.reason || '拖到文件夹上 · Esc 取消并回到原处'
    ctx.font = `500 12px ${FONT}`
    const lw = Math.min(ctx.measureText(label).width + 20, 520), ly = gy + gh + 8
    ctx.fillStyle = d.target ? DISK : d.reason ? '#5a2e2e' : TOOL_FILL; this.roundRect(gx, ly, lw, 24, 12); ctx.fill()
    ctx.fillStyle = d.target ? '#1a1407' : d.reason ? '#f3c4c4' : '#b7bec9'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    ctx.fillText(this.fitText(label, lw - 20), gx + 10, ly + 12)
    // 悬停计时圈：满了就飞进去
    if (d.hover && isFinite(d.hoverSince) && !this.fly) {
      const k = Math.min(1, (now() - d.hoverSince) / SPRING_MS)
      if (k > 0.15) {
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 3; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.arc(m.x, m.y, 14, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); ctx.stroke()
      }
    }
    ctx.restore()
  }

  /** Move the viewport at its edges so a single layout drag can travel beyond the screen. */
  private stepLayoutDrag(elapsed: number) {
    const g = this.layoutEditor.gesture, mouse = this.mouse
    if (!g?.moved || !mouse) { this.layoutEdgeSince = Infinity; return }
    const velocity = (value: number, low: number, high: number) => value < low + EDGE_PX
      ? -Math.min(1, (low + EDGE_PX - value) / EDGE_PX)
      : value > high - EDGE_PX ? Math.min(1, (value - high + EDGE_PX) / EDGE_PX) : 0
    const vx = velocity(mouse.x, 0, this.VW), vy = velocity(mouse.y, 64, this.VH)
    if (!vx && !vy) { this.layoutEdgeSince = Infinity; return }
    if (!Number.isFinite(this.layoutEdgeSince)) this.layoutEdgeSince = now()
    if (now() - this.layoutEdgeSince < EDGE_DELAY_MS) return
    const dx = vx * Math.min(32, elapsed) * 0.65 / this.cam.z
    const dy = vy * Math.min(32, elapsed) * 0.65 / this.cam.z
    this.cam.ox += dx; this.cam.oy += dy
    this.layoutEditor.pan(dx, dy)
  }

  // ---------- 主循环 ----------
  private frame = () => {
    this.raf = requestAnimationFrame(this.frame)
    const t = now(), elapsed = t - this.lastT
    this.fpsAcc += t - this.lastT; this.fpsN++; this.lastT = t
    this.frameNo++
    this.thumbs.frame = this.frameNo
    this.texts.frame = this.frameNo
    const { ctx, VW, VH } = this
    ctx.globalAlpha = 1
    ctx.fillStyle = '#11181d'; ctx.fillRect(0, 0, VW, VH)
    if (!this.root) return
    this.stepFly()
    this.stepLayoutDrag(elapsed)
    this.drawnCount = 0; this.drawnDirs = []; this.drawnFiles = []; this.drawnLabels = []; this.drawnStack = []
    // 聚焦中的代码格子缩小到画不出代码了，就退出聚焦；飞行被打断则放弃等待聚焦
    if (this.focus && this.screenRect(this.focus).w < CODE_PX) this.unfocus()
    if (this.pendingFocus && !this.fly) this.pendingFocus = null

    // 从根开始绘制：先把相机换算到根坐标系
    let c = { ...this.cam }
    while (c.anchor.parent) c = this.toParent(c)
    // A world-aligned dot field makes panning and zooming legible outside the groups.
    const spacing = 36 * Math.pow(2, Math.log2(c.z / this.fitZ()) % 1)
    const dx = ((VW / 2 - c.ox * c.z) % spacing + spacing) % spacing
    const dy = ((VH / 2 - c.oy * c.z) % spacing + spacing) % spacing
    ctx.fillStyle = '#29343b'
    for (let x = dx; x < VW; x += spacing) for (let y = dy; y < VH; y += spacing) ctx.fillRect(x, y, 1, 1)
    this.drawNode(this.root, c.ox, c.oy, c.z, 1)
    ctx.globalAlpha = 1
    for (const h of this.drawnDirs) this.drawSelection(h.node, h.sx, h.sy, h.sw, h.sh)
    if (this.hold) {
      // 长按拿起文件夹的进度（开头一小段不画，免得普通点击也闪一下）
      const k = (now() - this.hold.t0) / LONG_PRESS_MS
      if (k > 0.3) {
        ctx.save(); ctx.globalAlpha = 1; ctx.strokeStyle = ACCENT; ctx.lineWidth = 3; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.arc(this.hold.x, this.hold.y, 16, -Math.PI / 2, -Math.PI / 2 + Math.min(1, k) * Math.PI * 2); ctx.stroke()
        ctx.restore()
      }
    }
    this.drawLayoutHandles()
    this.stepDrag()
    this.drawDrag()

    // 悬停播放：鼠标下足够大的视频（平移、拖文件时不播）
    const hv = this.mouse && !this.drag && !this.canvas.classList.contains('dragging') ? this.hitFile(this.mouse.x, this.mouse.y) : null
    this.video.set(hv && hv.node.fileType === 'video' && Math.max(hv.sw, hv.sh) >= HOVER_PLAY_PX ? hv.node.entry : null)

    if (this.frameNo % 30 === 0) this.evictIfNeeded()

    const path = this.currentPath()
    const key = JSON.stringify(path.map(n => [n.id, n.name, n.entry?.path]))
    if (key !== this.lastCrumbKey) { this.lastCrumbKey = key; this.cb.onPath(path); this.publishNavigation() }

    if (this.frameNo % 10 === 0) {
      this.publishNavigation()
      const fps = Math.round(1000 / (this.fpsAcc / this.fpsN)); this.fpsAcc = 0; this.fpsN = 0
      const zr = c.z / this.fitZ()
      this.cb.onStats({
        fps, drawn: this.drawnCount, loaded: this.loadedDirs.size, unloaded: this.unloadCount,
        depth: path.length - 1, thumbs: this.thumbs.size,
        count: path[path.length - 1].childCount,
        zoom: zr < 1e4 ? zr.toFixed(zr < 10 ? 2 : 0) + '×' : '10^' + Math.log10(zr).toFixed(1),
        map: {
          x: this.root.originX, y: this.root.originY, width: this.root.width, height: this.root.height,
          nodes: (this.root.children ?? []).filter(n => n.kind === 'dir').map(n => ({ id: n.id, name: n.name, x: n.pos.x + n.originX * n.s, y: n.pos.y + n.originY * n.s, w: n.width * n.s, h: n.height * n.s, color: n.kind === 'dir' ? directoryColor(n) : TYPE_COLOR[n.fileType] })),
          viewport: { x: c.ox - VW / (2 * c.z), y: c.oy - VH / (2 * c.z), w: VW / c.z, h: VH / c.z },
        },
      })
    }
  }
}

/** target 是否等于 p 或在 p 之下 */
function under(p: string, target: string) {
  if (target === p) return true
  if (!target.startsWith(p)) return false
  const c = p.endsWith('/') || p.endsWith('\\') ? '' : target[p.length]
  return c === '' || c === '/' || c === '\\'
}

function ext(name: string) {
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i + 1).toUpperCase().slice(0, 5) : ''
}

export function fmtSize(n: number) {
  if (n < 1024) return n + ' B'
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1
  do { n /= 1024; i++ } while (n >= 1024 && i < u.length - 1)
  return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i]
}
