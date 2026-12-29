import { defaultBoard, resolveSkin } from '@core/skins'
import { DemandFrames, unseenFrames } from './demandFrames'
import { arrangeFolder as arrangeInAreas, blocksOf, type CanvasFolder } from '@core/canvasArrange'
import type { CanvasPicture } from '@core/canvasOps'
import { ViewportIndex } from './viewportIndex'
import { overviewThreshold, type CanvasBucket, type CanvasIndex } from '@core/canvasDirectory'
import { containsRank, readRegions, type CanvasRead } from './regions'
import { changeLimit, indexFiles, mergeListing } from '@core/directoryUpdates'
import { hiddenFolder } from '@core/folderVisibility'
import type { Preferences, Locale } from '@core/preferences'
import { isCsv } from '@core/csvTable'
import { assetPaper, assetRadius, pageMark } from './assetSurface'
import type { AgentFileChange } from '@core/agent'
import { TaskChanges, paintTaskChange } from './taskChanges'
import type { DirectoryView, Change } from '@core/canvasGroups'
import { folderGutter, selectionFocusArea, selectionOffsets, selectionPadding, type SelectionAction } from './selectionLayout'
import { paintOverviewTile, paintRegionPreview, previewBox } from './overviewTiles'
import { paintStack, planStacks, stackCover, stackViewport, revealThreshold, StackTransition, type OverviewStack } from './overviewStacks'
import { MediaReveal } from './mediaReveal'
import { advanceSeedReveal, beginSeedReveal, paintResultStatus, paintRevealingFrame, revealBounds, type SeedReveal } from './seedReveal'
import { FolderTextures } from './folderTextures'
import { CameraMotion, WheelGesture, type WheelMode } from './cameraMotion'
import { detailOpacity, FILE_HIT_PX, fileHitDistance, overviewItemAt, paintFolderOverview, paintMiniPage } from './folderOverview'
import { planAssetRows, planFolderColumns } from './adaptiveLayout'
import { planSmallFolder } from './smallFolderLayout'
import { notePreview } from './notePreview'
import { FolderMotion } from './folderMotion'
import { isNote, noteNodes, NoteNode, paintSection, paintText, type NoteHit } from './notes'
import { fitNote, headOf, INSET, LINE, NOTE_LIMITS, noteIdOf, freeColor, sectionAround, sectionOf, sizeFor, type CanvasNote } from '@core/canvasNotes'
import { AgentMotion } from './agentMotion'
import { paintFolderSurface } from './folderSurface'
import { groupTitle, paintGroupTitle, type GroupTitle } from './groupTitle'
import { generationGroup, type GenerationGroup } from './generationGroup'
import { paintDotGrid } from './dotGrid'
import { placeTransfer, trimmedFrame } from './transferPlacement'
import { paintLanding, projectSlot, paintDropHint } from './folderDrop'
import { FolderExit, paintFolderExit } from './folderExit'
import { DragAlignment, paintGuides, selectionBounds } from './dragAlignment'
import { Marquee } from './marquee'
import type { CanvasScene } from '@core/canvasScene'
import { missingLayout, emptyLayout, LAYOUT_FILE, type LayoutSnapshot } from '@core/directoryLayout'
import { frameHandles, resizeCursor } from './resizeHandles'
import { LayoutEditor, type LayoutEditState } from './layoutEditor'
import { applyDirectoryLayout, expandFrame, bubbleLayout, frameBox, paintOrder, contentMinimum, geometry, type FolderShape, type ResizeEdge } from './spatialLayout'
import { entryRevision, isPicture, isTextual, type DirectorySnapshot, type DirectoryChange, type Entry, type FileSource, type FileType } from '@core/types'
import { W0, H0, PAD, HEAD, GAP, PORTRAIT_RATIO, uniformGrid, planMap, planGroupRows, planWorkbench, spanFor, type Layout } from './layout'
import { planGallery, planPortraitColumn, planPortraitRows } from './galleryLayout'
import { fitMediaCaption, mediaBounds, mediaCaption, seedAspect, seedBounds, type MediaRect } from './mediaGeometry'
import { draftCamera, focusArea, focusCamera, projectOverview, withinFocusArea } from './focusGeometry'
import { group, estimateSlots, type Grouped } from './buckets'
import { folderHeader, FOLDER_HEADER_HEIGHT, type FolderAction } from './folderHeader'
import { ThumbStore, HiresStore, HoverVideo } from './media'
import { TextStore, TextDoc, COLORS } from './text'
import { drawCsvPreview } from './csvPreview'

// 画布核心：从原型搬过来的相机（浮动原点）、归一化、三级语义缩放、滞回、预取、LRU 释放。
// 数据换成 FileSource，缩略图换成真实图片，加了选中、悬停播放视频、放大换原图。

const COLLAPSE_RATIO = 0.75       // 折叠阈值 = 展开阈值 × 0.75（滞回）
const PREFETCH_RATIO = 0.75       // 预取阈值
const OVERVIEW_PX = 22
const HIRES_PX = 850              // 以物理像素判断是否需要高清预览
const HOVER_PLAY_PX = 160         // 视频屏幕宽度超过它，悬停时播放
const FOCUS_PX = 320              // 路径跳转到文件时，可见内容长边的目标尺寸
const DRAG_MIN_PX = 40            // Minimum width for folder handles and legacy file dragging.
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

export type { WheelMode } from './cameraMotion'

export interface Config { expand: number; thumb: number; cache: number }

export interface MapOverview {
  x: number; y: number
  width: number; height: number
  nodes: { id: number; name: string; x: number; y: number; w: number; h: number; color: string }[]
  viewport: { x: number; y: number; w: number; h: number }
}
export interface Stats { generation?: GenerationGroup; contentDirection?: number; stackedOverview?: boolean; emptyProject?: boolean; fps: number; drawn: number; loaded: number; unloaded: number; depth: number; zoom: string; thumbs: number; count: number; map: MapOverview }
export interface NavigationState { canReturnToOrigin: boolean; canBack: boolean; canForward: boolean; moving: boolean; dir: Entry | null }

export type FileAccent = { kind: 'added' | 'modified'; amount: number; glow: number }

export interface NoteState { id: string; /** The folder it is in. */ dir: string; kind: CanvasNote['kind']; text: string; color?: string; editing: boolean; draft: boolean }

export interface Callbacks {
  /** Only direct input and user navigation animation; never loading, resize or host playback. */
  onCameraInput?(): void
  onLayoutEdit?(state: LayoutEditState): void
  onLayoutCommit?(): void
  onPath(path: Node[]): void
  onNavigation?(state: NavigationState): void
  onStats(s: Stats): void
  onOpen(files: Entry[], index: number): void
  onSeedOpen?(entry: Entry): void
  onSelect(entry: Entry | null): void
  taskActive?(project: string, directory: string): boolean
  onAgentDrag?(entry: Entry | null, event?: PointerEvent, selection?: Entry[]): boolean
  onMultiSelect?(entries: Entry[]): void
  /** The area or text that is selected, and whether its words are being typed. */
  onNote?(note: NoteState | null): void
  onEntryChange?(previous: Entry, current: Entry | null): void
  /** 拖拽放下：把 file 移到 dest。由界面层调用数据源执行，完成后回调 afterMove */
  onMove(file: Entry, dest: Entry, point?: { x: number; y: number }, entries?: Entry[]): void
  /** 给用户的一句提示（比如拖放被拒绝的原因） */
  onNotice(text: string): void
  /** 代码文件进入 / 退出聚焦阅读（界面层在格子上盖真正的编辑器） */
  onFocus(entry: Entry | null): void
  /** A click that changed nothing but the selection. Null is blank canvas. */
  onTap?(entry: Entry | null, point: { x: number; y: number }): void
  /** Double-click on blank canvas, inside whichever open folder is under the pointer. */
  onAdd?(dir: Entry, point: { x: number; y: number }): void
  /** 右键：target 是点中的文件或文件夹（点在自动分组上为 null），dir 是新建文件夹会放进去的真实目录 */
  onContextMenu(ctx: { x: number; y: number; target: Entry | null; dir: Entry; isRoot: boolean; selection?: Entry[] }): void
}

/** 某一项当前在屏幕上的位置，给画布上方的 HTML 覆盖层（比如重命名输入框）定位用 */
export interface ScreenRect { x: number; y: number; w: number; h: number; kind: 'dir' | 'file'; expanded: boolean; labelY?: number }

type State = 'unloaded' | 'loading' | 'loaded' | 'error'

import { GenerationLinks } from './generationLinks'
import { seedPlacement, type SeedPoint } from './seedPlacement'
import { nodeTitle, projectSeeds } from '@core/seed'
import { canPlay, overPlay, paintPlay, playButton, type PlayButton } from './playback'
import { linkPulse, paintAudio, paintSeed, paintSeedLink, paintReferenceBadge } from './seedCard'
let nextId = 1
export class Node {
  canvasIndex?: CanvasIndex
  branchIndex = 0
  id = nextId++
  depth: number
  pos = { x: 0, y: 0 }; s = 1              // 在父坐标系中的位置与缩放
  width = W0; height = H0
  originX = 0; originY = 0; z = 0
  hiddenFolders?: Entry[]
  layoutSnapshot: LayoutSnapshot = missingLayout()
  mediaRevision?: string
  mediaReveal?: MediaReveal
  seedReveal?: SeedReveal
  generation?: GenerationGroup
  resultAt?: number
  mediaSize: { revision: string; width: number; height: number } | null = null
  children: Node[] | null = null
  /** Titles of areas and free text in this folder. */
  notes?: NoteNode[]
  state: State = 'unloaded'
  expanded = false; lastSeen = 0; loadedAt = 0
  childCount = 0; bucketCount = 0
  readonly initialCount: number
  layout: Layout | null = null
  autoLayoutShape?: FolderShape
  token = 0                                // 释放后作废进行中的加载
  pending: Promise<void> | null = null     // 进行中的加载，给需要等待的调用方（路径跳转）用
  flashAt = -Infinity                              // 刚被移动过来，画一个渐隐的高亮
  scroll = 0                               // 代码格子滚到第几行（可以是小数）
  textVisible = 0                          // 上一帧代码格子里能放下几行
  opened = false                           // 被忽略的目录（node_modules 等）用户主动打开过

  constructor(
    public name: string,
    public kind: 'dir' | 'file',
    public parent: Node | null,
    public entry: Entry | null,            // 虚拟分组没有 entry
    public items: Entry[] | null = null,   // 虚拟分组预先分配到的条目
    public region?: CanvasBucket,
  ) {
    this.depth = parent ? parent.depth + 1 : 0
    this.initialCount = region?.count ?? items?.length ?? entry?.childCount ?? 0
    if (kind === 'dir') {
      this.childCount = this.initialCount
      this.placeholder()
    }
  }
  /** 加载前只知道条目数，先用等格布局画占位；加载后按子项权重重新布局 */
  placeholder() { this.layout = uniformGrid(estimateSlots(this.childCount)) }
  /** 真实所在的目录：自动分组只是视图，要穿过去 */
  get realDir(): Node | null {
    let p = this.parent
    while (p && p.virtual) p = p.parent
    return p
  }
  get virtual() { return !this.entry }
  /** node_modules 之类：默认折叠，不自动加载 */
  get ignored() { return !!this.entry?.ignored && !this.opened }
  get seedRatio() {
    if (this.entry?.seed) return seedAspect(this.entry.seed.kind, this.entry.seed.aspectRatio)
    if (this.entry?.seedSlot) return seedAspect(this.fileType, this.entry.seedSlot.aspectRatio)
    return undefined
  }
  get fileType(): FileType { return this.entry?.fileType ?? 'doc' }
}

const TYPE_COLOR: Record<FileType, string> = { video: '#e8a33c', image: '#3fb8af', audio: '#9b7be8', code: '#6c9ef8', text: '#c9b27c', doc: '#8a96a8', plugin: '#7a80d8' }
const TYPE_LABEL: Record<FileType, string> = { video: '视频', image: '图片', audio: '音频', code: '代码', text: '文本', doc: '文档', plugin: '插件' }
const DIR_FILL = ['#1b2025', '#1d2329', '#20262c']
const BRANCH_COLORS = ['#6684af', '#459c8a', '#c89250', '#947bbd', '#bf748d']
const DIRECTORY_COLORS = ['#86bfb3', '#9aafd4', '#c5ae83', '#b2a1c9', '#8fb9cf', '#b5bc8e']
function directoryColor(node: Node): string {
  let branch = node
  while (branch.parent?.parent) branch = branch.parent
  let hash = 0
  for (const char of branch.name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return DIRECTORY_COLORS[hash % DIRECTORY_COLORS.length]
}
const ACCENT = '#9bbdb3'
const FONT = '"IBM Plex Sans","PingFang SC","Microsoft YaHei",sans-serif'
const MONO = '"IBM Plex Mono",Menlo,monospace'

interface Cam { anchor: Node; ox: number; oy: number; z: number }
export interface CanvasBookmark { path: string; id: string; x: number; y: number; zoom: number }
interface ViewPosition { cam: Cam; selected: Node | null; delivery?: boolean }
type SelectionListener = (frame: MediaRect | undefined, width: number, height: number, titles: MediaRect[]) => void
interface Hit { play?: PlayButton; header?: ReturnType<typeof folderHeader>; stack?: OverviewStack<Node>; node: Node; sx: number; sy: number; sw: number; sh: number }

// Directory sources return fresh objects on focus. Compare the full projected
// entry, including seed metadata that may change independently of media bytes.
function sameEntry(a: Entry | null, b: Entry) {
  return !!a && a.id === b.id && a.path === b.path && a.name === b.name &&
    a.kind === b.kind && a.size === b.size && a.mtime === b.mtime && a.csvRevision === b.csvRevision &&
    a.childCount === b.childCount && a.fileType === b.fileType && a.ignored === b.ignored &&
    a.plainFolder === b.plainFolder && JSON.stringify(a.plugin) === JSON.stringify(b.plugin) &&
    (a.seed === b.seed || JSON.stringify(a.seed) === JSON.stringify(b.seed)) &&
    (a.seedSlot === b.seedSlot || JSON.stringify(a.seedSlot) === JSON.stringify(b.seedSlot)) &&
    (a.generationRefs === b.generationRefs || JSON.stringify(a.generationRefs) === JSON.stringify(b.generationRefs))
}

function sameListing(node: Node, { direct, buckets }: Grouped) {
  const children = node.children
  if (!children || children.length !== direct.length + buckets.length || node.bucketCount !== buckets.length) return false
  if (!direct.every((entry, index) => sameEntry(children[index].entry, entry))) return false
  // Compare the records already held by unopened month groups. Never expand
  // them just to decide whether a foreground refresh changed the canvas.
  return buckets.every((bucket, index) => {
    const child = children[direct.length + index]
    return child.name === bucket.name && child.items?.length === bucket.items.length &&
      child.items.every((entry, i) => sameEntry(entry, bucket.items[i]))
  })
}

const now = () => performance.now()
const inside = (x: number, y: number, n: Node) => {
  const box = frameBox(n)
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
}

export class CanvasEngine {
  private readonly frames: DemandFrames
  readonly layoutEditor: LayoutEditor
  cfg: Config = { expand: 260, thumb: 60, cache: 300 }
  setConfig(key: keyof Config, value: number) {
    this.cfg[key] = value
    this.lastView = undefined
    this.frames.request()
  }
  keyboardEnabled = true
  /** Space occupied by an overlay composer, without changing camera coordinates. */
  bottomInset = 0
  viewInsets = { horizontal: 112, vertical: 190 }
  workbench = false
  private colors = defaultBoard
  private language: Locale = 'zh-CN'
  private grid = true
  private showCaptions = true
  private zoomSpeed = 1
  private reduceEffects = false
  private get motionReduced() { return this.reduceEffects || this.reducedMotion.matches }

  private hiddenNames = new Set<string>()

  configureWorkbench(options: Preferences, dark: boolean, language: Locale, colors = resolveSkin(options, dark).board) {
    this.frames.request()
    const changed = (Object.keys(colors) as (keyof typeof colors)[]).some(key => this.colors[key] !== colors[key])
    if (changed || this.language !== language || this.showCaptions !== options.captions)
      this.folderTextures.clear()
    this.colors = this.folderTextures.colors = colors
    this.language = language
    this.grid = options.grid
    this.showCaptions = options.captions
    this.zoomSpeed = options.zoomSpeed
    this.reduceEffects = options.reduceMotion
    this.overviewStacks = options.overviewStacks
    this.snapToNodes = options.snapToNodes
    this.wheelMode = options.wheelMode
    const names = options.hiddenFolders
    if (names.length !== this.hiddenNames.size || names.some(name => !this.hiddenNames.has(name))) {
      this.hiddenNames = new Set(names)
      if (this.root) this.queueRefresh([...this.observedDirs].map(d => d.entry!.path))
    }
  }

  snapToNodes = true
  overviewStacks = false
  private folderTextures = new FolderTextures()
  private viewportIndexes = new WeakMap<Node, ViewportIndex<Node>>()
  private stackPlans = new WeakMap<Node, OverviewStack<Node>[]>()
  private stackTransitions = new WeakMap<OverviewStack<Node>, StackTransition>()
  private stackedFiles = new Set<Node>()
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  private stackCovers = 0
  private stackedOverview = false
  /** As wide as the part at the left of the screen where a swipe goes back instead of moving the canvas. */
  edge = 0
  referenceRoot = (path: string) => path
  private panTool = false
  get handTool() { return this.panTool }
  set handTool(value: boolean) {
    if (value === this.panTool) return
    this.frames.request()
    this.panTool = value
    this.canvas.classList.toggle('space', value || this.spaceHeld)
  }
  private hidden = false
  get suspended() { return this.hidden }
  set suspended(value: boolean) {
    if (this.hidden === value) return
    this.hidden = value
    if (value) this.video.set(null)
    else this.lastView = undefined
    this.frames.request()
  }
  private picker?: (file: Entry) => void
  get pickReference() { return this.picker }
  set pickReference(value: ((file: Entry) => void) | undefined) {
    if (this.picker !== value) { this.picker = value; this.frames.request() }
  }
  /** What the open editor refers to: a label per file, and where its own card sits on screen. */
  private references?: { labels: Map<string, string>; target?: () => MediaRect | null | undefined }
  get draftReferences() { return this.references }
  set draftReferences(value: { labels: Map<string, string>; target?: () => MediaRect | null | undefined } | undefined) {
    if (this.references !== value) { this.references = value; this.frames.request() }
  }
  private referenceDrag?: (file: Entry, event: PointerEvent) => boolean
  get beginReferenceDrag() { return this.referenceDrag }
  set beginReferenceDrag(value: ((file: Entry, event: PointerEvent) => boolean) | undefined) {
    if (this.referenceDrag !== value) { this.referenceDrag = value; this.frames.request() }
  }
  updatesPaused = false

  private ctx: CanvasRenderingContext2D
  private VW = 0; private VH = 0; private dpr = 1
  private root: Node | null = null
  private cam!: Cam
  private deferredBookmark?: CanvasBookmark
  private externalCamera: { view: { x: number; y: number; zoom: number }; frame: { width: number; height: number } } | null = null
  private loadedDirs = new Set<Node>()
  private appliedLayouts = new WeakMap<Node, LayoutSnapshot>()
  private loadedImages?: Map<string, Entry>
  private readonly folderMotion = new FolderMotion()
  private readonly taskChanges = new TaskChanges()
  private readonly agentMotion = new AgentMotion<Node | NoteNode>()
  /** Folders that an agent is about to change, and until when that is expected. */
  private agentFolders = new Map<string, { actor: string; until: number }>()
  private readonly generationLinks = new GenerationLinks(() => this.frames.request())
  private unloadCount = 0
  private frameNo = 0; private drawnCount = 0
  private lastTrim = 0
  private lastStats = -Infinity
  private lastView?: Cam
  private drawnStack: Hit[] = []
  private captions: { node: Node; image: MediaRect; alpha: number; emphasized: boolean }[] = []
  private drawnDirs: Hit[] = []; private drawnFiles: Hit[] = []
  private fly: { node: Node; from: Cam; to: { ox: number; oy: number; z: number }; t0: number; dur: number; zoomStep: boolean; spotlight?: Node[] } | null = null
  private selected: Node | null = null
  private multiple = new Set<Node>()
  private drawnNotes: NoteHit[] = []
  private selectedNote: NoteNode | null = null
  private hoverNote: NoteNode | null = null
  private typing = false
  private selectedEntries: Entry[] = []
  private marquee?: Marquee<Node>
  private multiFrame?: MediaRect & { member: Node }
  private paintListeners = new Set<() => void>()
  /** DOM overlays follow the same camera and layout updates as the canvas. */
  subscribePaint(listener: () => void) {
    this.paintListeners.add(listener)
    return () => { this.paintListeners.delete(listener) }
  }
  private selectionListeners = new Set<SelectionListener>()
  subscribeSelectionFrame(listener: SelectionListener) {
    this.selectionListeners.add(listener)
    // A toolbar can change into a much larger recipe between frames.
    // Position it before the first paint using the most recent canvas hits.
    if (this.selected) this.publishSelectionFrame()
    return () => { this.selectionListeners.delete(listener) }
  }
  private publishSelectionFrame() {
    if (!this.selectionListeners.size) return
    const titles: MediaRect[] = []
    for (const hit of this.drawnStack) if (hit.header) titles.push(hit.header)
    const path = this.selected?.entry?.path
    const frame = this.marquee ? undefined : this.multiple.size > 1 ? this.multiFrame
      : path ? this.visibleSelection(path) ?? undefined : undefined
    for (const listener of this.selectionListeners) listener(frame, this.VW, this.VH, titles)
  }
  private backViews: ViewPosition[] = []
  private forwardViews: ViewPosition[] = []
  private readerOrigin: ViewPosition | null = null
  private mouse: { x: number; y: number } | null = null
  private galleryPreparing = false
  private thumbs: ThumbStore; private hires: HiresStore; private video: HoverVideo
  private lastCrumbKey = ''
  private zoomPercent = 100
  private zoomListeners = new Set<() => void>()
  getZoomPercent = () => this.zoomPercent
  subscribeZoom = (listener: () => void) => {
    this.zoomListeners.add(listener)
    return () => { this.zoomListeners.delete(listener) }
  }
  private fpsAcc = 0; private fpsN = 0; private lastT = now()
  private disposers: (() => void)[] = []
  private disposed = false
  private observedDirs = new Set<Node>()
  private directoryEpoch = 0
  private watchQueued = false
  private watchWaiters: (() => void)[] = []
  private dirtyPaths = new Map<string, Set<string> | null>()
  private fileIndexes = new WeakMap<Node, Map<string, Entry>>()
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
  private hoverPreview?: { node: Node; since: number }
  private readonly wheelGesture = new WheelGesture()
  private readonly motion = new CameraMotion()
  private spaceHeld = false; private spaceUsed = false
  /** 拖文件的状态。target 是会真正放进去的目录（已穿过自动分组），hover 是指针下最小的框（可能是分组），用来计时自动飞入 */
  private drag: {
    node: Node
    nodes: Set<Node>
    mixed: boolean
    target: Node | null; reason: string; via: string
    home: Cam                                           // 开始拖时的相机，Esc 取消时飞回来
    hover: Node | null; hoverSince: number; hoverX: number; hoverY: number
    edgeSince: number
    crumbEl: HTMLElement | null
    clientX: number; clientY: number
  } | null = null

  /** `unseen` draws a picture for an agent: nobody looks at this canvas or uses it. */
  constructor(private canvas: HTMLCanvasElement, private source: FileSource, private cb: Callbacks, private readonly unseen = false) {
    this.frames = new DemandFrames(() => this.frame(), () => this.releaseIdle(), unseen ? unseenFrames() : undefined)
    this.layoutEditor = new LayoutEditor(source, {
      root: () => this.root,
      folderExit: (node, start, peers) => this.folderExit(node, start, peers),
      picture: (node, slot) => this.visibleRect(node, slot),
      alignment: moving => this.createAlignment(moving),
      committed: cb.onLayoutCommit,
      currentNode: path => this.findLoaded(path),
      // Whoever takes hold of something wants it where it really is.
      beginView: () => { this.agentMotion.clear(); this.layoutHome = { ...this.cam }; this.layoutEdgeSince = Infinity },
      restoreView: () => { if (this.layoutHome) this.cam = { ...this.layoutHome }; this.layoutHome = null },
      layoutChanged: dir => {
        this.lastView = undefined
        this.folderTextures.invalidate(dir)
        this.stackPlans.delete(dir)
        this.viewportIndexes.delete(dir)
      },
      publish: state => { this.frames.request(); cb.onLayoutEdit?.(state) },
      notice: text => cb.onNotice(text),
      refresh: paths => this.refresh(paths),
    })
    this.ctx = canvas.getContext('2d')!
    const repaint = this.frames.request
    this.thumbs = new ThumbStore(source, entry => {
      this.folderTextures.imageReady(entry)
      repaint()
    }, repaint)
    this.hires = new HiresStore(source, repaint)
    this.video = new HoverVideo(source, repaint)
    this.texts = new TextStore(source, repaint)
    this.reducedMotion.addEventListener?.('change', repaint)
    this.disposers.push(() => this.reducedMotion.removeEventListener?.('change', repaint))
    const visibility = () => {
      if (document.hidden) this.video.set(null)
      repaint()
    }
    document.addEventListener?.('visibilitychange', visibility)
    this.disposers.push(() => document.removeEventListener?.('visibilitychange', visibility))
    document.fonts?.addEventListener?.('loadingdone', repaint)
    this.disposers.push(() => document.fonts?.removeEventListener?.('loadingdone', repaint))
    if (source.onDirectoryChange) this.disposers.push(source.onDirectoryChange(event => {
      if (event.root === this.root?.entry?.path) {
        this.directoryEpoch++
        if (event.settled) this.heldUntil = -Infinity
        // This window may be the one that saved these places.
        const saved = new Map(event.layouts?.map(l => [l.path, l.revision]))
        const paths = event.paths.filter(path => !saved.has(path) || this.findLoaded(path)?.layoutSnapshot.revision !== saved.get(path))
        if (paths.length) this.queueRefresh(paths, event.members)
      }
    }))
    this.bindInput()
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(canvas)
    this.disposers.push(() => ro.disconnect())
    this.resize()
    this.frames.request()
  }

  dispose() {
    this.motion.cancel()
    this.disposed = true
    this.zoomListeners.clear()
    this.selectionListeners.clear()
    this.paintListeners.clear()
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    if (this.root?.entry) void this.source.watchDirectories?.(this.root.entry.path, []).catch(() => {})
    this.frames.dispose()
    this.texts.dispose()
    this.disposers.forEach(d => d())
    this.video.set(null)
    this.folderTextures.clear()
    this.thumbs.dispose()
    this.hires.dispose()
  }

  // Optional host-driven effects use the existing canvas and its demand frames.
  // They never change layout documents, selection or the camera.
  private fileAccents?: ReadonlyMap<string, FileAccent>
  private spotlight?: { path: string; strength: number }
  setFileAccents(next?: ReadonlyMap<string, FileAccent>, spotlight?: { path: string; strength: number }) {
    if (this.fileAccents === next && this.spotlight === spotlight) return
    this.fileAccents = next
    this.spotlight = spotlight
    this.frames.request()
  }

  // Use the same painted hit as selection, including an in-flight thumbnail
  // reveal. A cached layout box may still contain the placeholder's aspect.
  private drawSpotlight(path: string, strength: number) {
    const hit = this.drawnFiles.findLast(f => f.node.entry?.path === path)
    if (!hit || this.motionReduced || Math.min(hit.sw, hit.sh) < 8) return
    const { ctx, VW, VH } = this
    ctx.save()
    ctx.globalAlpha = strength
    ctx.beginPath()
    ctx.rect(0, 0, VW, VH)
    ctx.roundRect(hit.sx - 2, hit.sy - 2, hit.sw + 4, hit.sh + 4, 7)
    ctx.fillStyle = '#0e253124'
    ctx.fill('evenodd')
    ctx.beginPath()
    ctx.roundRect(hit.sx - 2, hit.sy - 2, hit.sw + 4, hit.sh + 4, 7)
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#ffffffee'
    ctx.stroke()
    ctx.restore()
  }

  markTaskChanges(project: string, changes: AgentFileChange[]) {
    if (!this.workbench || this.root?.entry?.path !== project) return
    this.frames.request()
    const time = now()
    for (const change of changes) this.taskChanges.record(project, change.path, change.kind, time)
  }

  setRoot(entry: Entry) {
    this.frames.request()
    this.framingProject = this.workbench && !this.externalCamera
    this.taskChanges.clear()
    this.folderMotion.clear()
    this.agentMotion.clear()
    this.agentFolders.clear()
    this.motion.cancel()
    this.wheelGesture.reset()
    this.wheelLatch = null
    this.deferredBookmark = undefined
    this.layoutEditor.reset()
    this.folderTextures.clear()
    if (this.root) this.unloadDir(this.root)
    this.thumbs.clear()
    this.hires.clear()
    this.video.set(null)
    this.dirtyPaths.clear()
    this.unfocus()
    this.marquee = undefined; this.select(null); this.fly = null
    this.backViews = []; this.forwardViews = []
    this.directoryAnchor = null
    this.root = new Node(entry.name, 'dir', null, entry)
    if (this.workbench) this.root.opened = true
    this.cam = { anchor: this.root, ...this.fitView(this.root) }
    this.restoreExternalCamera()
    this.lastCrumbKey = ''
    this.ensureLoaded(this.root)
    this.publishNavigation()
  }

  /** Measure the usable viewport's center in the current folder, independent of parent reflow. */
  bookmark(): CanvasBookmark | undefined {
    if (this.deferredBookmark) return this.deferredBookmark
    if (!this.VW || !this.VH || this.root?.state !== 'loaded') return
    const dir = this.currentPath().findLast(n => n.kind === 'dir' && n.entry)
    if (!dir?.entry || dir.state !== 'loaded') return
    const c = this.camInFrame(this.cam, dir)
    return {
      path: dir.entry.path, id: dir.entry.id,
      x: (c.ox - dir.originX) / dir.width,
      y: (c.oy - this.bottomInset / (2 * c.z) - dir.originY) / dir.height,
      zoom: c.z / this.fitZ(dir),
    }
  }

  async restoreBookmark(view: CanvasBookmark) {
    if (!this.root || ![view.x, view.y, view.zoom].every(Number.isFinite) ||
      Math.abs(view.x) > 2 || Math.abs(view.y) > 2 || view.zoom < .05 || view.zoom > 1e6) return
    if (!this.VW || !this.VH) { this.deferredBookmark = view; return }
    const root = this.root, input = this.cameraChangedAt
    const dir = await this.walkTo(view.path)
    if (!dir || typeof dir === 'string' || dir.kind !== 'dir' || dir.entry?.id !== view.id ||
      !(await this.load(dir)) || this.disposed || root !== this.root || !this.attached(dir) ||
      this.fly || this.drag || input !== this.cameraChangedAt) return
    this.motion.cancel()
    this.framingProject = false
    const z = this.fitZ(dir) * view.zoom
    this.frames.request()
    this.cam = { anchor: dir, z, ox: dir.originX + view.x * dir.width,
      oy: dir.originY + view.y * dir.height + this.bottomInset / (2 * z) }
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
    this.motion.cancel()
    this.framingProject = false
    this.frames.request()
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

  private framingProject = false
  private cameraChangedAt = -Infinity
  private overviewReads = new Set<Node>()
  private overviewImages = 0
  private cameraInput() {
    this.frames.request()
    this.framingProject = false
    this.deferredBookmark = undefined
    this.cameraChangedAt = now()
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
    if (this.workbench && node === this.root && node.children?.length && this.VW > 0 && this.VH > this.bottomInset) {
      let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
      let titles = false, captions = false
      // Keep a single directory in the project overview without entering it.
      // Do not read unopened descendants or recompute after a thumbnail arrives.
      let limit = Math.min(this.VW / W0, (this.VH - this.bottomInset) / H0) * 1.65
      for (const child of node.children) {
        const r = frameBox(child)
        const rect = { x: r.x, y: r.y, w: r.width, h: r.height }
        const visible = child.seedRatio ? mediaBounds(rect, child.seedRatio, 1) : rect
        x = Math.min(x, visible.x); y = Math.min(y, visible.y)
        right = Math.max(right, visible.x + visible.w); bottom = Math.max(bottom, visible.y + visible.h)
        if (child.kind === 'dir') {
          titles = true
          limit = Math.min(limit, this.fitZ(child) * .94 / child.s)
        } else if (isPicture(child.fileType)) captions = true
      }
      for (const note of node.notes ?? []) {
        x = Math.min(x, note.pos.x); y = Math.min(y, note.pos.y)
        right = Math.max(right, note.pos.x + note.width); bottom = Math.max(bottom, note.pos.y + note.height)
      }
      if (right > x && bottom > y) return projectOverview({ x, y, w: right - x, h: bottom - y },
        this.VW, this.VH, this.bottomInset, titles, captions, limit, this.viewInsets)
    }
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

  private async listing(node: Node, names?: Set<string> | null) {
    const path = node.entry!.path
    const files = this.fileIndexes.get(node)
    if (names?.size && files && this.source.listUpdates) {
      const update = await this.source.listUpdates(path, [...names]).catch(() => null)
      const merged = update && mergeListing(files, update)
      if (merged) return merged
    }
    return this.source.list(path)
  }

  private async readDirectory(node: Node, names?: Set<string> | null): Promise<CanvasRead> {
    const path = node.entry!.path
    if (this.source.regions && Math.max(node.entry!.childCount ?? 0, node.childCount) >= overviewThreshold) {
      const resident = new Set(node.children?.filter(c => c.virtual && c.state === 'loaded').map(c => c.name))
      const view = await readRegions(this.source.regions, path, resident).catch(() => null)
      if (view) return view
    }
    const [entries, snapshot] = await Promise.all([
      this.listing(node, names),
      this.source.readLayout?.(path).catch(error => ({ ...missingLayout(), error: String(error) })) ?? Promise.resolve(missingLayout()),
    ])
    return { entries, snapshot }
  }


  // ---------- 加载与释放 ----------
  private ensureLoaded(node: Node, branch?: (path: string) => Promise<DirectorySnapshot | undefined>) {
    if (this.layoutEditor.interacting || this.disposed || node.kind !== 'dir' || node.state !== 'unloaded' || node.ignored) return
    node.state = 'loading'
    const token = ++node.token
    const finish = (entries: Entry[], snapshot?: LayoutSnapshot, view?: CanvasRead) => {
      if (node.state !== 'loading' || node.token !== token) return
      if (this.layoutEditor.interacting) { node.state = 'unloaded'; return }
      if (snapshot) node.layoutSnapshot = snapshot
      this.rebuild(node, entries, view)
      if (node === this.root && !node.loadedAt && !this.fly && !this.externalCamera && (!this.workbench || this.framingProject)) this.cam = { anchor: node, ...this.fitView(node) }
      node.state = 'loaded'; node.loadedAt = now()
      this.loadedDirs.add(node)
    }
    if (node.region && node.parent?.canvasIndex && this.source.regions) {
      const path = node.parent.entry!.path
      const index = node.parent.canvasIndex
      node.pending = this.source.regions.files(path, index, node.region).then(items => {
        if (node.token !== token || this.disposed) return
        if (!items) {
          node.state = 'error'
          this.queueRefresh([path])
          return
        }
        node.items = items
        finish(items)
      }).catch(() => {
        if (node.token === token) node.state = 'error'
      }).finally(() => {
        if (node.token === token) {
          node.pending = null
          this.overviewReads.delete(node)
          this.frames.request()
        }
      })
    } else if (node.items) finish(node.items)
    else {
      this.observedDirs.add(node)
      // Install the watcher before the first read so an early write is not missed.
      node.pending = this.syncWatches().then(async () => {
        if (node.token !== token || this.disposed) return
        try {
          const cached = branch && await branch(node.entry!.path)
          if (node.token !== token || this.disposed) return
          const view = cached ?? await this.readDirectory(node)
          finish(view.entries, view.snapshot, view)
        }
        catch { if (node.token === token) node.state = 'error' }
      }).finally(() => {
        if (node.token === token) {
          node.pending = null
          this.overviewReads.delete(node)
          this.frames.request()
        }
      })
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

  private queueRefresh(paths: string[], members?: DirectoryChange['members']) {
    if (this.disposed) return
    for (const path of paths) {
      const prior = this.dirtyPaths.get(path)
      const names = members?.find(change => change.path === path)?.names
      const combined = prior === null || !names ? null : new Set([...(prior ?? []), ...names])
      this.dirtyPaths.set(path, combined && combined.size <= changeLimit ? combined : null)
    }
    if (this.refreshTimer || this.refreshing) return
    this.refreshTimer = setTimeout(async () => {
      this.refreshTimer = null
      if (this.layoutEditor.interacting || this.drag || this.hold || this.fly || this.updatesPaused || this.heldUntil > now()) { this.queueRefresh([]); return }
      const root = this.root
      const hints = this.dirtyPaths
      this.dirtyPaths = new Map()
      const dirty = [...hints.keys()]
      this.refreshing = true
      try {
        await Promise.all([...this.observedDirs].filter(d => hints.has(d.entry!.path)).map(d => d.pending))
        if (root === this.root && !this.disposed) await this.refresh(dirty, hints)
      } finally {
        this.refreshing = false
        if (this.dirtyPaths.size) this.queueRefresh([])
      }
    }, members?.length ? 32 : 100)
  }

  /** Explicit refresh and foreground recovery share the same incremental update path. */
  async refreshLoaded() {
    const root = this.root
    if (!root) return true
    await Promise.all([...this.observedDirs].map(d => d.pending))
    if (root !== this.root || this.disposed) return true
    const paths = [...this.observedDirs].map(d => d.entry!.path)
    this.texts.refreshUnwatched(new Set(paths))
    return this.refresh(paths)
  }

  /** 等目录加载完；加载中被释放会重试 */
  private async load(node: Node, branch?: (path: string) => Promise<DirectorySnapshot | undefined>): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      if (node.state === 'loaded') return true
      if (node.state === 'error') return false
      this.ensureLoaded(node, branch)
      if (node.pending) await node.pending
    }
    return node.state === 'loaded'
  }

  /**
   * 用新条目重建子节点。按稳定 ID（分组按名字）复用已有节点，保留它们已加载的内容。
   * 相机存的是锚点自身坐标，锚点对象不换，父级重排版时画面就不会跳。
   */
  private rebuild(node: Node, entries: Entry[], view?: CanvasRead) {
    if (!node.virtual && (this.source.listUpdates || this.workbench)) {
      const files = indexFiles(entries)
      if (files) this.fileIndexes.set(node, files)
      else this.fileIndexes.delete(node)
    }
    const previouslyHidden = node.hiddenFolders
    if (this.workbench && !node.virtual) {
      node.hiddenFolders = this.hiddenNames.size ? entries.filter(e => hiddenFolder(e, this.hiddenNames)) : undefined
      if (node.hiddenFolders?.length) entries = entries.filter(e => !hiddenFolder(e, this.hiddenNames))
    }
    if (this.workbench && !node.virtual && entries.some(e => e.seed?.result)) entries = projectSeeds(entries)
    const snapshot = node.layoutSnapshot
    if (snapshot.document) entries = entries.filter(e => e.name !== LAYOUT_FILE)
    const doc = snapshot.document
    const index = view?.index
    const g: Grouped = index
      ? { direct: entries, buckets: index.buckets.map(b => ({ name: b.name, items: view.loaded?.get(b.name) ?? [] })) }
      : node.virtual || (doc && !doc.grouping) ? { direct: entries, buckets: [] } : group(entries)
    const previousLayout = this.appliedLayouts.get(node)
    if (node.state === 'loaded' && !node.virtual && !index && !node.canvasIndex &&
        previousLayout && previousLayout.revision === snapshot.revision && previousLayout.error === snapshot.error &&
        (previousLayout.document === snapshot.document ||
          JSON.stringify(previousLayout.document) === JSON.stringify(snapshot.document)) &&
        sameListing(node, g)) return false

    node.canvasIndex = index
    this.folderTextures.invalidate(node)
    if (this.loadedImages) this.folderTextures.coversChanged()
    this.loadedImages = undefined
    const old = new Map<string, Node>()
    const byPath = new Map<string, Node>()
    for (const c of node.children ?? []) old.set(c.entry ? 'e' + c.entry.id : 'b' + c.name, c)
    for (const c of node.children ?? []) if (c.entry) byPath.set(c.entry.path, c)
    // A layout revision is not a file edit. Only actual sidecar/image changes
    // can invalidate the previews of otherwise unchanged tables.
    const dependencies = new Set<string>()
    const trackDependency = (entry: Entry) => {
      if (entry.fileType === 'image' || /\.(csv|tsv)\.schema\.json$/i.test(entry.name))
        dependencies.add(entry.path)
    }
    const kids: Node[] = []
    const project = this.root?.entry?.path, dir = (node.entry ?? node.realDir?.entry)?.path
    const tracking = this.workbench && node.state === 'loaded' && project && dir && this.cb.taskActive?.(project, dir)
    // What an agent does on the canvas is shown by its cursor. Files it moves are not new.
    const byAgent = !!dir && (this.agentFolders.get(dir)?.until ?? 0) > now()
    for (const e of g.direct) {
      // Atomic saves replace the inode; retain the file's selection and camera node.
      const samePath = byPath.get(e.path)
      // A manual link can merge two already visible entries. Redirect the seed tab
      // before removing its old node, without treating the real file as deleted.
      const seedNode = e.seedSlot && old.get('e' + e.seedSlot.id)
      const outputNode = old.get('e' + e.id)
      if (seedNode?.entry && outputNode) {
        old.delete('e' + seedNode.entry.id)
        if (this.selected === seedNode) this.select(outputNode)
        this.cb.onEntryChange?.(seedNode.entry, e)
      }
      const r = outputNode ?? seedNode ?? (e.kind === 'file' && samePath?.entry && old.has('e' + samePath.entry.id) ? samePath : undefined)
      if (r && r.kind === e.kind) {
        old.delete('e' + r.entry!.id)
        const previous = r.entry!
        if (r.kind === 'dir' && r.entry && r.entry.path !== e.path) this.unloadDir(r)   // 改过名，里面的路径全过期了
        const revised = entryRevision(previous) !== entryRevision(e)
        if (revised) { trackDependency(previous); trackDependency(e) }
        if (!e.seedSlot || previous.seedSlot?.id !== e.seedSlot.id || revised) {
          r.seedReveal = undefined
          r.resultAt = undefined
        }
        // A manual association can merge two visible files. Never cover an
        // existing result with the old seed or announce it as newly generated.
        if (this.workbench && !outputNode && seedNode?.entry?.seed) {
          if (e.fileType === 'image' || e.fileType === 'video') {
            r.seedReveal = beginSeedReveal(seedNode.entry.seed, now(), e.seedSlot?.manual)
            r.seedReveal.frame = r.lastSeen
          } else if (e.fileType === 'audio') r.resultAt = now()
        }
        r.entry = e; r.name = e.name; r.mediaRevision = undefined
        if (revised || JSON.stringify(previous.seedSlot) !== JSON.stringify(e.seedSlot) ||
          JSON.stringify(previous.seed) !== JSON.stringify(e.seed)) {
          if (tracking && !byAgent && e.kind === 'file') this.taskChanges.record(project, e.path, 'modified', now())
          if (this.selected === r) this.select(r)
          if (this.focus === r) this.cb.onFocus(e)
          this.cb.onEntryChange?.(previous, e)
        }
        if (r.kind === 'dir') { r.childCount = r.state === 'loaded' ? r.childCount : e.childCount ?? 0; if (r.state !== 'loaded') r.placeholder() }
        kids.push(r)
      } else {
        if (node.state === 'loaded') trackDependency(e)
        // A cached table may have missed sidecar edits while its folder was unloaded.
        if (isCsv(e.name)) this.texts.recheckTable(e)
        if (tracking && !byAgent && !previouslyHidden?.some(h => h.id === e.id)) this.taskChanges.record(project, e.path, 'added', now())
        kids.push(new Node(e.name, e.kind, node, e))
      }
    }
    for (const [i, b] of g.buckets.entries()) {
      const region = index?.buckets[i]
      const items = region && !b.items.length ? null : b.items
      const r = old.get('b' + b.name) ?? new Node(b.name, 'dir', node, null, items, region)
      old.delete('b' + b.name)
      if (r.state === 'loading' || r.state === 'error' || (!items && r.state === 'loaded')) {
        this.unloadDir(r)
        r.pending = null
      }
      r.region = region
      r.items = items
      r.childCount = region?.count ?? b.items.length
      if (r.state === 'loaded' && items) this.rebuild(r, items)
      else r.placeholder()
      kids.push(r)
    }
    const present = tracking && old.size ? new Set(g.direct.map(e => e.path)) : undefined
    for (const r of old.values()) {
      if (r.entry) trackDependency(r.entry)
      const hidden = !!node.hiddenFolders?.some(h => h.id === r.entry?.id)
      if (!hidden && tracking && r.entry && !present?.has(r.entry.path))
        this.taskChanges.record(project, r.entry.path, 'deleted', now())
      this.removed(r, hidden)
      if (r.kind === 'dir') this.unloadDir(r)
    }
    if (dependencies.size) this.texts.dependenciesChanged(dependencies)
    if (!node.parent) kids.forEach((child, i) => { child.branchIndex = i })
    node.children = kids
    if (this.workbench) node.generation = generationGroup(node, kids, node.generation, now())
    node.bucketCount = g.buckets.length
    node.childCount = entries.length + (index?.buckets.reduce((n,b) => n + b.count, 0) ?? 0)
    if (this.selected === node) this.select(node)
    const mediaCount = kids.filter(k => {
      const type = this.workbench ? k.entry?.seed?.kind ?? k.fileType : k.fileType
      return k.kind === 'file' && (type === 'image' || type === 'video')
    }).length
    const shape = node === this.root && kids.every(k => k.kind === 'dir') ? 'map'
      : node.autoLayoutShape ?? 'default'
    const seedRatios = this.workbench && kids.length <= 24 && kids.every(k => k.entry?.seed || k.entry?.seedSlot)
      ? kids.map(k => k.seedRatio!) : []
    const folders = kids.some(k => k.kind === 'dir')
    let adaptive: Layout | null = null
    let compact: Layout | null = null
    if (this.workbench && !doc && !node.bucketCount && kids.length <= 24) {
      if (shape === 'map') adaptive = planFolderColumns(kids.map(k => k.initialCount))
      else if (!folders) {
        const ratios = kids.map(k => k.seedRatio ?? (k.fileType === 'video' ? 16/9 :
          k.fileType === 'audio' ? 2.5 : k.fileType === 'plugin' ? 8/5 : k.fileType === 'image' ? 4/3 : null))
        if (node.parent && !node.virtual && kids.length <= 4)
          compact = planSmallFolder(ratios, shape === 'portrait')
        if (!compact && ratios.some(r => r !== null)) {
          // Stable listing metadata only. Decoding a preview must never move
          // an item under the pointer or change the slot of a finished seed.
          adaptive = planAssetRows(ratios.map(r => r ?? 1), {
            justify: kids.length >= 5 && mediaCount === kids.length,
            bottom: shape === 'portrait' ? W0 * PORTRAIT_RATIO : H0,
          })
        }
      }
    }
    // Portrait seed sheets target the nominal landscape frame. A tall folder
    // has its own full-height plan, including for a single seed or result.
    const portraits = shape === 'portrait' && (compact || adaptive) ? null
      : planPortraitRows(seedRatios) ?? planPortraitColumn(seedRatios)
    const startingLayout = this.workbench
      ? portraits ?? compact ?? adaptive
        ?? planWorkbench(kids.length, folders, shape)
        ?? (folders && kids.length <= 32 ? planGroupRows(kids.map(k => k.kind === 'dir')) : null)
      : null
    node.layout = startingLayout ?? (mediaCount >= Math.max(1, kids.length * .6)
      ? planGallery(kids.map(k => {
        const ratio = this.workbench && k.seedRatio
        if (ratio) return ratio
        const image = k.entry && this.thumbs.peek(k.entry)
        return image ? image.width / image.height : k.kind === 'dir' ? W0 / H0 : 4 / 3
      }))
      : planMap(kids.map(k => k.kind === 'dir' ? 1.2 + spanFor(k.childCount) * 0.1 : 1)))
    this.reflowLayouts(node)
    this.appliedLayouts.set(node, snapshot)
    return true
  }

  /** A new subtree only needs its own layout and possible ancestor growth.
   * Reconcile shrinking frames once at the end of a changed refresh batch. */
  private reflowLayouts(start = this.root) {
    if (!start) return
    if (start === this.root) {
      const frame = start.layoutSnapshot.document?.canvas
      start.originX = frame?.x ?? 0
      start.originY = frame?.y ?? 0
      start.width = frame?.width ?? W0
      start.height = frame?.height ?? H0
    }
    const visit = (node: Node) => {
      if (!node.children || !node.layout) return
      this.stackPlans.delete(node)
      this.lastView = undefined
      this.viewportIndexes.delete(node)
      const groupItems = node.virtual ? node.parent?.layoutSnapshot.document?.grouping?.groups[node.name]?.items : undefined
      const document = node.virtual ? (groupItems ? { ...emptyLayout(), items: groupItems } : null) : node.layoutSnapshot.document
      applyDirectoryLayout(node.children, node.layout, document)
      if (!node.virtual) node.notes = noteNodes(node, node.bucketCount ? undefined : document?.notes, now())
      node.children.forEach(visit)
      if (expandFrame(node)) {
        bubbleLayout(node)
        for (let parent = node.parent; parent; parent = parent.parent) this.viewportIndexes.delete(parent)
      }
    }
    visit(start)
  }

  private removed(node: Node, hidden = false) {
    if (this.fly?.node === node) this.fly = null
    if (!hidden && node.entry) this.cb.onEntryChange?.(node.entry, null)
    if (this.selected === node || this.multiple.has(node)) this.select(null)
    if (this.focus === node || this.pendingFocus === node) this.unfocus()
    node.children?.forEach(child => this.removed(child, hidden))
  }

  /** 重新读取这些目录。它们的上一级也刷新，因为条目数变了会影响在上一级里占几格 */
  async refresh(dirPaths: string[], hints?: Map<string, Set<string> | null>) {
    const root = this.root
    if (!root || this.disposed) return true
    if (this.layoutEditor.interacting) { this.queueRefresh(dirPaths); return true }
    const emptyProject = this.workbench && root.state === 'loaded' && root.children?.length === 0
    const want = new Set(dirPaths)
    const settle = this.workbench && !this.motionReduced && !this.drag && !this.fly
      ? this.folderMotion.capture(this.drawnDirs.filter(h => h.node.parent && h.node.entry &&
          want.has(h.node.entry.path) && Math.max(h.sw, h.sh) >= 64).map(h => h.node), now())
      : undefined
    const todo = new Set<Node>()
    for (const d of this.observedDirs) {
      if (want.has(d.entry!.path)) { todo.add(d); const p = d.realDir; if (p) todo.add(p) }
    }
    // 没加载的目标目录：找到它所在的已加载目录去刷新
    for (const d of [...this.loadedDirs]) for (const c of d.children ?? []) {
      if (c.kind === 'dir' && c.entry && want.has(c.entry.path)) { const p = d.virtual ? d.realDir : d; if (p) todo.add(p) }
    }
    const showAgent = this.watchAgent(todo)
    let success = true, changed = false
    const failed = new Set<Node>()
    await Promise.all([...todo].map(async d => {
      if (d.pending) await d.pending
      if (root !== this.root || this.disposed || !this.observedDirs.has(d)) return
      const token = ++d.token, path = d.entry!.path
      try {
        const view = await this.readDirectory(d, hints?.get(path))
        if (this.layoutEditor.interacting) { this.queueRefresh([path]); return }
        const inside = await this.readMoved(d, view.entries)
        if (root === this.root && !this.disposed && d.token === token && this.observedDirs.has(d)) {
          d.layoutSnapshot = view.snapshot
          const before = inside.size ? [...d.children ?? []] : []
          if (this.rebuild(d, view.entries, view)) changed = true
          this.openMoved(d, before, inside)
          d.state = 'loaded'; this.loadedDirs.add(d)
        }
      } catch {
        if (root === this.root && !this.disposed && d.token === token && this.observedDirs.has(d)) {
          this.rebuild(d, []); d.state = 'error'; failed.add(d); changed = true
        }
      }
    }))
    // A folder that was removed fails as well, until the one around it has been read.
    success = ![...failed].some(d => this.observedDirs.has(d) && this.attached(d))
    if (root === this.root && !this.disposed) {
      if (this.layoutEditor.interacting) { this.queueRefresh(dirPaths); return true }
      if (changed) {
        this.reflowLayouts()
        this.checkNote()
        showAgent?.()
        if (success && !this.motionReduced) settle?.(now())
      }
      this.reattachCam()
      // First imports can arrive via upload, the desktop watcher, or an agent.
      // A user may have panned far from the origin while the project was empty.
      if (emptyProject && root.children?.length && !this.externalCamera && !this.fly) {
        const fit = this.fitView(root)
        const view = this.camInFrame(this.cam, root)
        if (Math.abs(view.z / fit.z - 1) > .001 || Math.hypot(view.ox - fit.ox, view.oy - fit.oy) * fit.z > 1)
          this.flyTo(root, fit)
      }
      if (changed) {
        this.lastCrumbKey = ''
        this.frames.request()
      }
      if (!success) this.cb.onNotice('部分目录暂时无法读取；恢复后会自动更新，也可以手动刷新。')
    }
    return success
  }

  /** A folder that an agent just made holds what was here a moment ago. It is read before the canvas changes, so
   * the pictures stay where they are and only the frame is new. */
  private async readMoved(dir: Node, entries: Entry[]) {
    const inside = new Map<string, CanvasRead>()
    if (!dir.entry || !dir.expanded || (this.agentFolders.get(dir.entry.path)?.until ?? 0) < now()) return inside
    const known = new Set(dir.children?.map(c => c.entry?.id))
    const fresh = entries.filter(e => e.kind === 'dir' && !e.ignored && !known.has(e.id)).slice(0, 12)
    await Promise.all(fresh.map(async e => { const view = await this.readDirectory(new Node(e.name, 'dir', dir, e)).catch(() => null); if (view) inside.set(e.id, view) }))
    return inside
  }
  private openMoved(dir: Node, before: Node[], inside: Map<string, CanvasRead>) {
    if (!inside.size) return
    const old = new Map(before.flatMap(n => n.entry ? [[n.entry.id, n.entry] as const] : []))
    for (const node of dir.children ?? []) {
      const view = node.entry && inside.get(node.entry.id)
      if (!view || node.state !== 'unloaded') continue
      for (const entry of view.entries) { const from = old.get(entry.id); if (from) this.thumbs.moved(from, entry) }
      node.layoutSnapshot = view.snapshot
      this.rebuild(node, view.entries, view)
      // Loaded a while ago as far as fading in is concerned.
      node.state = 'loaded'; node.loadedAt = 1
      this.loadedDirs.add(node); this.observedDirs.add(node)
    }
    void this.syncWatches()
  }

  /** 锚点被移出树时，沿父链退到仍在树里的节点 */
  private reattachCam() {
    const attached = (n: Node) => { for (let x = n; x.parent; x = x.parent) if (!x.parent.children?.includes(x)) return false; return true }
    while (this.cam.anchor.parent && !attached(this.cam.anchor)) Object.assign(this.cam, this.toParent(this.cam))
  }

  /** 移动完成：刷新两边目录，选中并高亮新位置的文件 */
  async afterMove(fromDir: string, toDir: string, paths: string | string[], changed: string[] = []) {
    const root = this.root
    await this.refresh([fromDir, toDir, ...changed])
    if (root !== this.root || this.disposed) return
    const wanted = new Set(Array.isArray(paths) ? paths : [paths])
    const nodes: Node[] = []
    for (const dir of this.loadedDirs) {
      if ((dir.virtual ? dir.realDir : dir)?.entry?.path !== toDir) continue
      for (const child of dir.children ?? []) if (child.entry && wanted.has(child.entry.path)) nodes.push(child)
    }
    this.selectMany(new Set(nodes))
    if (nodes.length <= 16) for (const node of nodes) node.flashAt = now()
    const n = nodes[0]
    if (nodes.length === 1 && n.kind === 'dir') {
      const r = this.screenRect(n)
      if (r.x + r.w < 32 || r.y + r.h < 32 || r.x > this.VW - 32 || r.y > this.VH - 72)
        this.focusNode(n, Math.min(500, this.VW * .72, this.VH * .68))
    }
  }

  // Reuse the canvas snapshot for the first grid/list paint. The directory
  // component still revalidates against its source in the background.
  cachedFiles(path: string) {
    const dir = this.findLoaded(path)
    const files = dir && this.fileIndexes.get(dir)
    return files ? [...files.values()] : null
  }

  private findLoaded(path: string): Node | null {
    if (this.root?.entry?.path === path) return this.root
    for (const d of this.loadedDirs) for (const c of d.children ?? []) if (c.entry?.path === path) return c
    return null
  }

  private unloadDir(node: Node) {
    this.folderTextures.invalidate(node)
    this.overviewReads.delete(node)
    this.appliedLayouts.delete(node)
    this.fileIndexes.delete(node)
    this.stackPlans.delete(node)
    this.viewportIndexes.delete(node)
    if (this.loadedImages) this.folderTextures.coversChanged()
    this.loadedImages = undefined
    node.children?.forEach(c => { if (c.kind === 'dir') this.unloadDir(c) })
    if (node.state === 'loaded') this.unloadCount++
    if (this.selected?.parent === node || [...this.multiple].some(n => n.parent === node)) this.select(null)
    if (this.focus?.parent === node || this.pendingFocus?.parent === node) this.unfocus()
    node.generation = undefined
    node.canvasIndex = undefined
    if (node.region) node.items = null
    node.children = null; node.state = 'unloaded'; node.expanded = false; node.token++
    this.loadedDirs.delete(node)
    if (this.observedDirs.delete(node)) void this.syncWatches()
  }

  private activeWalks = 0
  private evictIfNeeded() {
    if (this.activeWalks || this.layoutEditor.interacting || this.loadedDirs.size <= this.cfg.cache) return
    const protectedSet = new Set<Node>()
    for (let a: Node | null = this.cam.anchor; a; a = a.parent) protectedSet.add(a)
    for (let a: Node | null = this.selected; a; a = a.parent) protectedSet.add(a)
    for (let a: Node | null = this.fly?.node ?? null; a; a = a.parent) protectedSet.add(a)
    for (const node of this.multiple) {
      for (let a: Node | null = node; a && !protectedSet.has(a); a = a.parent) protectedSet.add(a)
    }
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

  private viewportIndex(dir: Node) {
    // During a live drag the geometry and z order are provisional. Commit
    // invalidates the changed directories, cancellation restores the old index.
    if (!dir.children || dir.children.length < 256 || this.layoutEditor.gesture?.moved) return
    let index = this.viewportIndexes.get(dir)
    if (index?.children !== dir.children) {
      index = new ViewportIndex(dir.children)
      this.viewportIndexes.set(dir, index)
    }
    return index
  }

  private childAt(dir: Node, x: number, y: number) {
    const index = this.viewportIndex(dir)
    return index ? index.topAt(x, y, inside) : paintOrder(dir.children!).findLast(child => inside(x, y, child))
  }

  // Changing the floating origin must never change magnification during a pan.
  private reanchor() {
    const cam = this.cam, VW = this.VW
    while (cam.anchor.parent && (cam.z * cam.anchor.width < VW ||
        cam.ox < cam.anchor.originX || cam.ox > cam.anchor.originX + cam.anchor.width ||
        cam.oy < cam.anchor.originY || cam.oy > cam.anchor.originY + cam.anchor.height)) {
      Object.assign(cam, this.toParent(cam))
    }
    // 向下：某个子目录覆盖视口且包含屏幕中心，则切换到它
    for (;;) {
      const a = cam.anchor
      if (a.state !== 'loaded') break
      const c = this.childAt(a, cam.ox, cam.oy)
      if (!c || c.kind !== 'dir' || cam.z * c.s * c.width < VW) break
      Object.assign(cam, this.toChild(cam, c))
    }
  }

  private normalize(pivot?: { x: number; y: number; factor: number }) {
    this.reanchor()
    const cam = this.cam, VW = this.VW
    const requested = cam.z
    // 根目录不允许缩得太小
    if (cam.anchor === this.root) {
      const minZ = Math.min(VW / cam.anchor.width, this.VH / cam.anchor.height) * 0.5
      if (cam.z < minZ) cam.z = minZ
    }
    // 放大上限：中心落在文件上，文件最多放到 1.5 倍视口；落在空白处，anchor 最多 20 倍视口
    const a = cam.anchor
    const under = a.state === 'loaded' ? this.childAt(a, cam.ox, cam.oy) ?? null : null
    if (under && under.kind === 'file') cam.z = Math.min(cam.z, VW * 1.5 / (under.s * under.width))
    else if (!under) cam.z = Math.min(cam.z, VW * 20 / a.width)
    // A pan may put a larger file under the center. A pinch must never jump
    // back to its fit limit or reverse direction on the first small delta.
    if (pivot) {
      const previous = requested / pivot.factor
      cam.z = pivot.factor >= 1
        ? Math.min(requested, Math.max(previous, cam.z))
        : Math.max(requested, Math.min(previous, cam.z))
    }
    // Keep the pivot fixed even when the zoom limit clips part of the wheel delta.
    if (pivot && requested !== cam.z) {
      const difference = 1 / requested - 1 / cam.z
      cam.ox += (pivot.x - VW / 2) * difference
      cam.oy += (pivot.y - this.VH / 2) * difference
    }
  }

  // ---------- 渲染 ----------
  private resize() {
    const { clientWidth, clientHeight } = this.canvas
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (!clientWidth || !clientHeight || (clientWidth === this.VW && clientHeight === this.VH && dpr === this.dpr)) return
    this.frames.request()
    this.lastView = undefined
    this.motion.cancel()
    this.dpr = dpr
    const prevW = this.VW
    const visible = this.workbench && this.cam && this.root && !this.fly && prevW
      ? this.camInFrame(this.cam, this.currentPath().at(-1)!) : null
    const previousFit = this.fitZ(visible?.anchor)
    this.VW = clientWidth; this.VH = clientHeight
    if (this.deferredBookmark) {
      const view = this.deferredBookmark
      this.deferredBookmark = undefined
      void this.restoreBookmark(view)
    }
    if (this.externalCamera) { this.fly = null; this.restoreExternalCamera() }
    else if (this.cam && this.root) {
      if (prevW === 0 || (this.framingProject && !this.fly && !this.layoutEditor.interacting)) this.cam = {anchor:this.root, ...this.fitView(this.root)}
      else if (visible) {
        const nextFit = this.fitZ(visible.anchor)
        if (Math.abs(visible.z / previousFit - 1) < .005)
          visible.oy += this.bottomInset / 2 * (1/nextFit - 1/previousFit)
        visible.z *= nextFit / previousFit
        this.cam = visible
      }
    }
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
  private fitText(text: string, maxW: number) {
    const ctx = this.ctx
    if (maxW <= 0) return ''
    if (ctx.measureText(text).width <= maxW) return text
    let lo = 0, hi = text.length
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, m) + '…').width <= maxW) lo = m; else hi = m - 1 }
    return text.slice(0, lo) + '…'
  }

  private requestOverview = (entry: Entry, edge: number) => {
    if (edge < OVERVIEW_PX) return
    this.requestGroupPreview(entry, edge)
  }
  private requestGroupPreview = (entry: Entry, edge: number) => {
    if (edge >= 9 && this.overviewImages < 8 && this.thumbs.prefetch(entry)) this.overviewImages++
  }
  private peekOverview = (entry: Entry) => this.thumbs.peek(entry)

  private drawNode(node: Node, ox: number, oy: number, z: number, alpha: number) {
    const { ctx, VW, VH, cfg } = this
    const sw = node.width * z, sh = node.height * z
    const sx = (node.originX - ox) * z + VW / 2, sy = (node.originY - oy) * z + VH / 2
    if (sx > VW || sy > VH || sx + sw < 0 || sy + sh + (node.kind === 'file' ? 22 : 0) < 0) return
    this.drawnCount++
    if (node.kind === 'file') {
      const effect = this.fileAccents?.size && node.entry ? this.fileAccents.get(node.entry.path) : undefined
      const enter = effect && !this.motionReduced ? effect.amount : 0
      if (enter && sw > 32 && sh > 24) {
        ctx.save()
        const k = 1 - .035 * enter
        ctx.translate((sx + sw / 2) * (1 - k), (sy + sh / 2) * (1 - k) + 6 * enter)
        ctx.scale(k, k)
        this.drawFile(node, sx, sy, sw, sh, alpha * (1 - enter))
        ctx.restore()
      } else this.drawFile(node, sx, sy, sw, sh, alpha)
      return
    }
    this.drawnStack.push({ node, sx, sy, sw, sh })
    const gesture = this.layoutEditor.gesture
    if (this.drag?.nodes.has(node) || ((gesture?.exit?.preview || gesture?.drop?.progress === 1) && gesture.drop?.moving.has(node))) alpha *= 0.3
    if (node.ignored) { this.drawIgnored(node, sx, sy, sw, sh, alpha); return }

    // Rendering follows the same curve in both zoom directions. Only pointer
    // ownership has hysteresis, so a stopped pinch cannot toggle hit targets.
    const edge = this.workbench ? Math.max(sw, sh) : sw
    const detail = this.workbench && node.parent ? detailOpacity(edge, cfg.expand * COLLAPSE_RATIO, cfg.expand) : 1
    node.expanded = this.workbench ? detail >= (node.expanded ? .35 : .65)
      : sw >= (node.expanded ? cfg.expand * COLLAPSE_RATIO : cfg.expand)
    // Additional visible groups share a bounded, one-level preview budget at rest.
    const settled = !this.fly && this.lastT - this.cameraChangedAt >= 140
    if (node.region) {
      if (edge >= 145 && node.state === 'unloaded' && this.overviewReads.size < 4) {
        this.ensureLoaded(node)
        if (node.pending) this.overviewReads.add(node)
      }
    } else if (edge >= Math.min(150, cfg.expand * PREFETCH_RATIO)) this.ensureLoaded(node)
    else if (this.workbench && node.parent && settled && node.state === 'unloaded' &&
        this.overviewReads.size < 4 && Math.max(this.observedDirs.size, this.loadedDirs.size) < Math.floor(cfg.cache * .8)) {
      // A small album inside a clearly visible group should not look empty on
      // first visit. Keep dense or distant collections lazy.
      const parentEdge = Math.max(node.parent.width, node.parent.height) * z / node.s
      const smallAlbum = parentEdge >= 200 && node.childCount <= 12 && edge >= 44
      if (Math.min(sw, sh) >= (smallAlbum ? 30 : 62)) {
        this.ensureLoaded(node)
        if (node.pending) this.overviewReads.add(node)
      }
    }

    const frame = { x: sx, y: sy, w: sw, h: sh }
    const surface = this.workbench && node.parent && !this.motionReduced
      ? this.folderMotion.project(node, frame, z, this.lastT) : frame
    if (surface !== frame) this.frames.request()
    const [cx, cy, cw, ch] = this.clampRect(surface.x, surface.y, surface.w, surface.h)
    ctx.globalAlpha = alpha

    if (sw < 40 && !this.workbench) {
      // 层级 1：色块 + 数量
      ctx.fillStyle = this.workbench ? this.tint(node) + '28' : node.virtual ? '#34465c' : '#3b4250'
      this.roundRect(sx, sy, sw, sh, 2); ctx.fill()
      if (sw >= 26) {
        ctx.fillStyle = this.workbench ? this.colors.title : '#c8ced8'; ctx.font = `500 ${Math.max(8, sw * 0.3)}px ${FONT}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(String(node.childCount), sx + sw / 2, sy + sh / 2)
      }
      this.drawnDirs.push({ node, sx, sy, sw, sh })
      return
    }

    // Only child directories are framed on the project canvas.
    const tint = this.tint(node)
    if (this.workbench) {
      if (node.parent) {
        const active = this.selected === node || this.multiple.has(node) || this.drag?.target === node
        const lifted = gesture?.moved && !gesture.resize && gesture.node === node && !gesture.exit?.preview
        paintFolderSurface(ctx, { x: cx, y: cy, w: cw, h: ch }, node.parent === this.root, active, lifted, this.colors)
      }
    } else {
      ctx.fillStyle = node.parent ? DIR_FILL[node.depth % 3] : '#171c21'
      this.roundRect(cx, cy, cw, ch, Math.min(14, sw * 0.035)); ctx.fill()
      ctx.strokeStyle = node.parent ? tint + '2c' : '#30383e'; ctx.lineWidth = 1
      if (node.virtual) ctx.setLineDash([5, 5])
      ctx.stroke(); ctx.setLineDash([])
    }
    this.drawnDirs.push({ node, sx, sy, sw, sh })

    const title = this.workbench && node.parent ? groupTitle(node, surface, VW, this.fitZ(node.parent), sw) : null
    const fade = this.workbench && this.motionReduced ? 1 : Math.min(1, (now() - node.loadedAt) / 220)
    if (node.state === 'loaded' && fade < 1) this.frames.request()
    if (this.workbench && node.region && node.state !== 'error' && (node.state !== 'loaded' || fade < 1)) {
      ctx.globalAlpha = alpha * (node.state === 'loaded' ? 1 - fade : 1)
      paintRegionPreview(ctx, surface, node.childCount, this.colors.dark)
      ctx.globalAlpha = alpha
    }
    if (this.workbench && node.parent && (detail < 1 || node.state !== 'loaded')) {
      if (node.state === 'loaded') {
        node.lastSeen = this.frameNo
        ctx.globalAlpha = alpha * fade * (1 - detail * detail)
        const rect = { x:sx, y:sy, w:sw, h:sh }
        let editing = gesture?.moved ? gesture.node : null
        while (editing && editing.depth > node.depth) editing = editing.parent
        if (editing === node) paintFolderOverview(ctx, node, rect, this.peekOverview, true, this.seedCover, this.colors)
        else this.folderTextures.draw(ctx, node, rect, this.dpr, settled, this.peekOverview,
          node.childCount <= 12 ? this.requestGroupPreview : this.requestOverview, this.seedCover)
        ctx.globalAlpha = alpha
      }
      if (node.state !== 'loaded' || detail === 0 || !node.children?.length) {
        if (sw >= 68 && sh >= 48 && (node.state === 'error' || (node.children?.length === 0 && !node.notes))) {
          ctx.fillStyle = node.state === 'error' ? this.colors.warning : this.colors.secondary
          ctx.font = '10px ' + FONT
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.fillText(node.state === 'error' ? '读取失败' : '空', sx + sw / 2, sy + sh / 2 + 8)
        }
        this.drawFolderHeader(node, sx, sy, sw, sh, alpha, title)
        return
      }
    }
    if (!this.workbench && !node.expanded) {
      this.drawDirectoryCover(node, sx, sy, sw, sh, alpha, tint)
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha, title)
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
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha, title)
      return
    }

    node.lastSeen = this.frameNo
    if (node.children!.length === 0 && !node.notes) {
      ctx.fillStyle = '#5c6573'; ctx.font = `${Math.max(12, Math.min(28, sw * 0.03))}px ${FONT}`
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      if (!this.workbench || node.parent) ctx.fillText(this.language === 'en' ? 'Empty folder' : this.language === 'zh-TW' ? '空資料夾' : '空文件夹', sx + sw / 2, sy + sh / 2)
      this.drawFolderHeader(node, sx, sy, sw, sh, alpha, title)
      return
    }
    if (this.workbench && node === this.root && node.canvasIndex && !node.layoutSnapshot.document &&
        node.bucketCount === node.children!.length && node.bucketCount >= 20)
      this.drawRegionSummary(node, ox, oy, z, alpha)
    const firstCaption = this.captions.length, firstHit = this.drawnStack.length
    const filesBefore = this.drawnFiles.length, dirsBefore = this.drawnDirs.length
    const liveAlpha = alpha * fade * (1 - (1 - detail) ** 2)
    const notesBefore = this.drawnNotes.length
    if (node.notes) this.drawNotes(node, ox, oy, z, liveAlpha, true)
    const stacked = this.drawStacks(node, ox, oy, z, liveAlpha)
    const visible = this.viewportIndex(node)?.candidates(
      ox - (VW / 2 + 1) / z, oy - (VH / 2 + 23) / z, ox + (VW / 2 + 1) / z, oy + (VH / 2 + 1) / z
    ) ?? paintOrder(node.children!)
    // Things being carried pass over the others.
    const layers = this.agentMotion.size ? [...visible].sort((a, b) => Number(this.agentMotion.moving(a, this.lastT)) - Number(this.agentMotion.moving(b, this.lastT))) : visible
    for (const c of layers) {
      const opacity = stacked?.get(c) ?? 0
      if (opacity >= 1) continue
      const hits = this.drawnStack.length, files = this.drawnFiles.length, labels = this.captions.length
      const carried = this.agentMotion.size ? this.carried(c) : undefined, { x, y, s } = carried ?? { x: c.pos.x, y: c.pos.y, s: c.s }
      this.drawNode(c, (ox - x) / s, (oy - y) / s, z * s, liveAlpha * (1 - opacity))
      if (opacity >= .5) {
        // Only the dominant layer is interactive during the transition.
        this.drawnStack.length = hits
        this.drawnFiles.length = files
        this.captions.length = labels
      }
    }
    if (!node.expanded) {
      this.drawnStack.length = firstHit
      this.drawnFiles.length = filesBefore
      this.drawnDirs.length = dirsBefore
      this.captions.length = firstCaption
    } else if (this.captions.length > firstCaption) this.drawCaptions(firstCaption, firstHit)
    if (node.notes) this.drawNotes(node, ox, oy, z, liveAlpha, false)
    if (!node.expanded) this.drawnNotes.length = notesBefore
    // Chrome is drawn after this group's contents, before later siblings: no click-through.
    this.drawFolderHeader(node, sx, sy, sw, sh, alpha, title)
  }

  private drawNotes(dir: Node, ox: number, oy: number, z: number, alpha: number, sections: boolean) {
    const { ctx, VW, VH } = this
    // Areas inside of others are drawn on top of them.
    const nodes = dir.notes!.filter(n => n.section === sections)
    if (sections && nodes.length > 1) nodes.sort((a, b) => b.width * b.height - a.width * a.height)
    ctx.save()
    for (const node of nodes) {
      const at = (this.agentMotion.size ? this.agentMotion.at(node, this.lastT) : undefined) ?? { x: node.pos.x, y: node.pos.y, w: node.width * node.s, h: node.height * node.s }
      const box = { x: (at.x - ox) * z + VW / 2, y: (at.y - oy) * z + VH / 2, w: at.w * z, h: at.h * z }
      if (box.x > VW + 8 || box.y > VH + 24 || box.x + box.w < -8 || box.y + box.h < -8) continue
      const age = this.motionReduced ? 1 : Math.min(1, (this.lastT - node.bornAt) / 280)
      if (age < 1) this.frames.request()
      ctx.globalAlpha = alpha * Math.max(0, age)
      const active = this.selectedNote === node, state = { active, hovered: this.hoverNote === node, editing: active && this.typing }
      const scale = z * at.w / (node.width * node.s)
      let grip = box
      if (sections) grip = paintSection(ctx, node, box, scale, FONT, (text, w) => this.fitText(text, w), this.colors, state)
      else paintText(ctx, node, box, scale, FONT, this.colors, { ...state, over: !!dir.children?.length && !!this.childAt(dir, at.x + at.w / 2, at.y + at.h / 2) })
      this.drawnNotes.push({ node, box, grip, order: this.drawnStack.length })
    }
    ctx.restore()
  }
  /** Text is taken anywhere, an area by its title or its border. What lies on top of either comes first. */
  private noteAt(x: number, y: number): NoteNode | null {
    if (!this.workbench || !this.layoutEditor.active) return null
    const within = (r: MediaRect, by = 0) => x >= r.x - by && x <= r.x + r.w + by && y >= r.y - by && y <= r.y + r.h + by
    return this.drawnNotes.findLast(({ node, box, grip, order }) =>
      (within(grip) || (node.section && within(box, 4) && !within(box, -5))) &&
      !this.drawnStack.some((d, i) => i >= order && x >= d.sx && x <= d.sx + d.sw && y >= d.sy && y <= d.sy + d.sh))?.node ?? null
  }

  private publishNote() {
    const n = this.selectedNote
    this.frames.request()
    this.cb.onNote?.(n && { id: n.id, dir: n.parent.entry?.path ?? '', kind: n.note.kind, text: n.saved.text, color: n.note.color, editing: this.typing, draft: n.draft })
  }
  private selectNote(node: NoteNode | null, typing = false) {
    if (node) this.select(null)
    if (this.selectedNote === node && this.typing === typing) return
    this.selectedNote = node; this.typing = !!node && typing
    this.publishNote()
  }
  /** After a refresh: it may be gone or look different. */
  private checkNote() {
    const n = this.selectedNote
    if (!n) return
    // Whoever is typing goes on, even if somebody else has just removed it.
    if (!this.typing && !n.parent.notes?.includes(n)) this.selectNote(null)
    else this.publishNote()
  }
  /** The selected area or text on screen, for the field and the tools that lie over it. */
  noteView() {
    const n = this.selectedNote
    if (!n || !this.attached(n.parent)) return null
    const c = this.camInFrame(this.cam, n.parent), z = c.z
    const box = { x: (n.pos.x - c.ox) * z + this.VW / 2, y: (n.pos.y - c.oy) * z + this.VH / 2, w: n.width * z, h: n.height * z }
    return { ...box, px: n.note.size * z, band: headOf(n.note.size) * z, width: this.VW, height: this.VH - this.bottomInset, moving: !!this.layoutEditor.gesture?.moved }
  }
  private noteDir(path: string) {
    const dir = this.findLoaded(path)
    if (!dir || dir.kind !== 'dir' || dir.state !== 'loaded' || !this.layoutEditor.active) { this.cb.onNotice('请先打开这个文件夹'); return }
    if (dir.layoutSnapshot.error) { this.cb.onNotice(dir.layoutSnapshot.error); return }
    if (dir.bucketCount || dir.canvasIndex) { this.cb.onNotice('这个文件夹按月份分组显示，暂时不能添加文字'); return }
    return dir
  }
  /** As large as the folder's other words, unless that could not be read at this zoom. */
  private noteSize(dir: Node, kind: CanvasNote['kind'], z: number) {
    const usual = sizeFor(dir === this.root ? W0 : dir.width, kind), px = usual * z
    return px >= 11 && px <= 30 ? usual : (kind === 'section' ? 16 : 14) / z
  }
  /** Nothing is saved until the words are there. */
  addNote(kind: CanvasNote['kind'], path: string, client?: { x: number; y: number }) {
    const dir = this.noteDir(path)
    if (!dir || this.layoutEditor.interacting) return
    const c = this.camInFrame(this.cam, dir), rect = this.canvas.getBoundingClientRect(), z = c.z, size = this.noteSize(dir, kind, z)
    const x = client ? c.ox + (client.x - rect.left - this.VW / 2) / z : c.ox, y = client ? c.oy + (client.y - rect.top - this.VH / 2) / z : c.oy
    this.draftNote(dir, kind === 'text' ? fitNote({ kind, text: '', x: x - INSET.x * size, y: y - (INSET.y + LINE / 2) * size, width: 1, height: 1, size, auto: true })
      : { kind, text: '', x, y, width: Math.max(size * 12, 340 / z), height: Math.max(size * 8, 220 / z), size, color: this.nextColor(dir) })
  }
  private nextColor(dir: Node) { return freeColor(Object.fromEntries((dir.notes ?? []).map(n => [n.id, n.note]))) }
  /** An area around what is selected. If there is one already, its title is edited. */
  addSection() {
    const nodes = this.multiple.size ? [...this.multiple] : this.selected ? [this.selected] : [], parent = nodes[0]?.parent
    if (!parent?.entry || nodes.some(n => n.parent !== parent)) { this.cb.onNotice('请在同一层级选择项目'); return }
    const dir = this.noteDir(parent.entry.path)
    if (!dir || this.layoutEditor.interacting) return
    const notes = Object.fromEntries((dir.notes ?? []).map(n => [n.id, n.note])), boxes = nodes.map(n => this.seenRect(n)), homes = new Set(boxes.map(b => sectionOf(notes, b)))
    const home = homes.size === 1 && dir.notes?.find(n => homes.has(n.id))
    if (home && dir.children!.filter(c => sectionOf(notes, this.seenRect(c)) === home.id).length === nodes.length) return this.selectNote(home, true)
    const size = this.noteSize(dir, 'section', this.camInFrame(this.cam, dir).z)
    this.draftNote(dir, { kind: 'section', text: '', size, color: this.nextColor(dir), ...sectionAround(boxes, size) })
  }
  private draftNote(dir: Node, note: CanvasNote) {
    const node = NoteNode.fresh(dir, note)
    dir.notes = [...dir.notes ?? [], node]
    this.selectNote(node, true)
  }
  editNote() { if (this.selectedNote && !this.layoutEditor.interacting) this.selectNote(this.selectedNote, true) }
  /** Text grows while it is typed. */
  typeNote(text: string) {
    const n = this.selectedNote
    if (!n || !this.typing || n.section) return
    n.set(fitNote({ ...n.saved, text }))
    this.frames.request()
  }
  /** Nothing means the words stay as they were. Text without words is removed. */
  async finishNote(text: string | null) {
    const n = this.selectedNote
    if (!n || !this.typing) return
    const dir = n.parent, words = n.section ? text?.replace(/\s+/g, ' ').trim().slice(0, NOTE_LIMITS.title) : text?.replace(/\r/g, '').replace(/\s+$/, '').slice(0, NOTE_LIMITS.text)
    this.typing = false
    n.set(n.saved)
    const without = () => { const rest = dir.notes?.filter(o => o !== n); dir.notes = rest?.length ? rest : undefined }
    const lost = !dir.notes?.includes(n), fresh = n.draft || lost
    if (fresh) without()
    if (words === undefined || (fresh && !words) || (n.section && !words) || (!fresh && words === n.saved.text)) {
      if (fresh) this.selectNote(null); else this.publishNote()
      return
    }
    if (!words) return this.removeNote()
    const saved = await this.layoutEditor.write(dir, () => {
      n.draft = false
      n.set(fitNote({ ...n.saved, text: words }))
      if (fresh) dir.notes = [...dir.notes ?? [], n]
    })
    if (!saved && fresh) this.selectNote(null); else this.checkNote()
  }
  async changeNote(change: { color?: string | null; larger?: boolean }) {
    const n = this.selectedNote
    if (!n || n.draft || this.typing) return
    await this.layoutEditor.write(n.parent, () => {
      const { color, ...note } = n.note, size = change.larger === undefined ? note.size : note.size * (change.larger ? 1.25 : .8), next = change.color === undefined ? color : change.color
      const grow = n.section ? headOf(size) - headOf(note.size) : 0
      n.set(fitNote({ ...note, size, ...(next && { color: next }), ...(n.section ? { y: note.y - grow, height: note.height + grow } : !note.auto ? { width: note.width * size / note.size } : {}) } as CanvasNote))
    })
    this.checkNote()
  }
  async removeNote() {
    const n = this.selectedNote
    if (!n || n.draft) return
    this.selectNote(null)
    await this.layoutEditor.write(n.parent, () => { const rest = n.parent.notes?.filter(o => o !== n); n.parent.notes = rest?.length ? rest : undefined })
  }

  /** What is seen of an item in its folder's units: the picture itself, or the frame. */
  private seenRect(node: Node | NoteNode): MediaRect {
    if (isNote(node)) return { x: node.pos.x, y: node.pos.y, w: node.width * node.s, h: node.height * node.s }
    const box = frameBox(node), frame = { x: box.x, y: box.y, w: box.width, h: box.height }
    return node.kind === 'file' ? this.visibleRect(node, frame) : frame
  }
  /** Drawn on its way: same shape as at its place, only moved and scaled. */
  private carried(node: Node) {
    const now = this.agentMotion.at(node, this.lastT)
    if (!now) return
    const seen = this.seenRect(node), f = now.w / seen.w
    return { x: now.x - (seen.x - node.pos.x) * f, y: now.y - (seen.y - node.pos.y) * f, s: node.s * f }
  }
  /** An agent moves files and then saves their places. Nothing in between is shown. */
  holdFiles(ms = 4000) { this.heldUntil = now() + ms }
  private heldUntil = -Infinity

  /** Changes to these folders come from an agent and are shown being made. */
  expectAgent(actor: string, folders: string[], ms = 15_000) {
    for (const folder of folders) this.agentFolders.set(folder, { actor, until: now() + ms })
  }
  private watchAgent(dirs: Iterable<Node>) {
    if (!this.agentFolders.size || this.motionReduced || this.suspended || document.hidden) return
    const before: { dir: Node; actor: string; places: Map<Node | NoteNode, { rect: MediaRect; x: number; y: number; s: number }> }[] = []
    for (const dir of dirs) {
      const expected = dir.entry && this.agentFolders.get(dir.entry.path)
      if (!expected) continue
      if (expected.until < now()) { this.agentFolders.delete(dir.entry!.path); continue }
      if (dir.expanded && dir.children && dir.children.length < 256) before.push({ dir, actor: expected.actor, places: new Map([...dir.children, ...dir.notes ?? []].map(c => [c, { rect: this.seenRect(c), x: c.pos.x, y: c.pos.y, s: c.s }])) })
    }
    return before.length ? () => {
      const time = now()
      for (const { dir, actor, places } of before) {
        if (!this.attached(dir)) continue
        this.agentMotion.start(actor, [...dir.children ?? [], ...dir.notes ?? []].flatMap(node => {
          const old = places.get(node)
          // A folder that only grew around its contents was not touched. Its frame has a motion of its own.
          if (!old || (!isNote(node) && node.kind === 'dir' && old.x === node.pos.x && old.y === node.pos.y && old.s === node.s)) return []
          return [{ node, from: old.rect, to: this.seenRect(node) }]
        }), time, this.camInFrame(this.cam, dir).z)
      }
      this.frames.request()
    } : undefined
  }

  private drawRegionSummary(node: Node, ox: number, oy: number, z: number, alpha: number) {
    const groups = node.children!
    const first = frameBox(groups[0])
    const opacity = 1 - detailOpacity(first.width * z, 32, 64)
    const x = (first.x - ox) * z + this.VW / 2, y = (first.y - oy) * z + this.VH / 2 - 19
    if (!opacity || x < 6 || y < 14 || y > this.VH || this.VW - x < 200) return
    const hovered = this.mouse && groups.find(group => {
      const box = frameBox(group)
      const left = (box.x - ox) * z + this.VW / 2, top = (box.y - oy) * z + this.VH / 2
      return this.mouse!.x >= left && this.mouse!.x <= left + box.width * z &&
        this.mouse!.y >= top && this.mouse!.y <= top + box.height * z
    })
    const from = groups.at(-1)!.name.slice(0, 7), to = groups[0].name.slice(0, 7)
    const label = hovered?.name ?? (from === to ? from : from + ' – ' + to)
    const n = (hovered?.childCount ?? node.childCount).toLocaleString(this.language)
    const count = this.language === 'en' ? n + ' files' : n + (this.language === 'zh-TW' ? ' 個檔案' : ' 个文件')
    const suffix = hovered ? '' : '   ·   ' + groups.length + (this.language === 'en' ? ' groups' : this.language === 'zh-TW' ? ' 組' : ' 组')
    const ctx = this.ctx
    ctx.save()
    ctx.globalAlpha = alpha * opacity
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = '600 12px ' + FONT
    ctx.fillStyle = this.colors.title
    ctx.fillText(label, x, y)
    const offset = ctx.measureText(label).width + 14
    ctx.font = '12px ' + FONT
    ctx.fillStyle = this.colors.secondary
    ctx.fillText(count + suffix, x + offset, y)
    ctx.restore()
  }

  private drawStacks(dir: Node, ox: number, oy: number, z: number, alpha: number) {
    if (!this.workbench || !this.overviewStacks || !dir.children || dir.children.length < 12 ||
        (this.marquee && this.mouse && this.marquee.dragged(this.mouse))) return
    let stacks = this.stackPlans.get(dir)
    if (!stacks) {
      const items = dir.children.filter(c => c.kind === 'file' && !c.entry?.seed).map(item => {
        const { x, y, width, height } = frameBox(item)
        return { item, frame: { x, y, w: width, h: height } }
      })
      stacks = planStacks(items)
      this.stackPlans.set(dir, stacks)
    }
    if (!stacks.length) return
    const area = stackViewport(this.VW, this.VH)
    const reduced = this.motionReduced
    let hidden: Map<Node, number> | undefined
    for (const stack of stacks) {
      let transition = this.stackTransitions.get(stack)
      if (!transition) {
        transition = new StackTransition()
        this.stackTransitions.set(stack, transition)
      }
      const opacity = transition.update(stack.size * z, revealThreshold(stack, area), this.lastT, reduced)
      if (opacity > 0 && opacity < 1) this.frames.request()
      if (!opacity || stack.members.some(c => this.selected === c || this.multiple.has(c))) continue
      hidden ??= new Map()
      for (const child of stack.members) {
        hidden.set(child, opacity)
        if (opacity >= .5) this.stackedFiles.add(child)
      }
      const b = stack.bounds
      const rect = stackCover({
        x: (b.x - ox) * z + this.VW / 2, y: (b.y - oy) * z + this.VH / 2, w: b.w * z, h: b.h * z
      })
      const { x, y, w, h } = rect
      if (x + w < 0 || y + h < 0 || x > this.VW || y > this.VH) continue
      const cover = stack.members.find(c => c.fileType === 'image') ?? stack.members[0]
      // Never decode a video or fan out into all of a stack's files at overview scale.
      const image = cover.fileType !== 'image' || !cover.entry ? null
        : w >= 64 && this.stackCovers++ < 8 ? this.thumbs.get(cover.entry) : this.thumbs.peek(cover.entry)
      const hover = opacity >= .5 && !!this.mouse && !this.handTool && !this.spaceHeld &&
        this.mouse.x >= x && this.mouse.x <= x + w && this.mouse.y >= y && this.mouse.y <= y + h
      this.ctx.globalAlpha = alpha * opacity
      paintStack(this.ctx, rect, stack.members.length, cover.fileType, image, hover, FONT)
      this.drawnCount++
      if (opacity >= .5) {
        if (!dir.parent) this.stackedOverview = true
        this.drawnStack.push({ node: dir, stack, sx: x, sy: y, sw: w, sh: h })
      }
    }
    return hidden
  }

  private openStack(dir: Node, stack: OverviewStack<Node>) {
    const b = stack.bounds
    const area = stackViewport(this.VW, this.VH)
    const target = focusCamera(b, area, this.VW, this.VH, Math.max(area.w, area.h))
    target.z = Math.max(target.z, 32 / stack.size)
    // The entire region can fit in a narrow pane at just below the usual
    // thumbnail threshold. Explicitly opening it should still reveal images.
    const previews = stack.members.flatMap(child => {
      if (child.fileType !== 'image' || !child.entry) return []
      const box = frameBox(child)
      const x = (box.x - target.ox) * target.z + this.VW / 2
      const y = (box.y - target.oy) * target.z + this.VH / 2
      return x < this.VW && y < this.VH && x + box.width * target.z > 0 && y + box.height * target.z > 0
        ? [child.entry] : []
    })
    if (previews.length <= 32) void this.thumbs.prepare(previews)
    this.navigateTo(dir, target)
  }

  // Wait for the whole folder so the next row participates in collision checks too.
  private drawCaptions(start: number, firstHit: number) {
    const { ctx } = this
    ctx.save()
    ctx.font = `11px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let i = start; i < this.captions.length; i++) {
      const { node, image, emphasized, alpha } = this.captions[i]
      const label = fitMediaCaption(image, this.drawnStack, firstHit)
      if (!label) continue
      const left = Math.max(label.x, 0), right = Math.min(label.x + label.w, this.VW)
      if (right <= left) continue
      ctx.globalAlpha = alpha
      ctx.fillStyle = emphasized ? this.colors.focus : this.colors.title
      ctx.fillText(this.fitText(node.name, right - left), (left + right) / 2, label.y + label.h / 2)
      this.drawnStack.push({ node, sx: label.x, sy: label.y, sw: label.w, sh: label.h })
    }
    this.captions.length = start
    ctx.restore()
  }

  private tint(node: Node) {
    if (!this.workbench) return directoryColor(node)
    let branch = node
    while (branch.parent?.parent) branch = branch.parent
    return BRANCH_COLORS[branch.branchIndex % BRANCH_COLORS.length]
  }

  private drawFolderHeader(node: Node, sx: number, sy: number, sw: number, sh: number, alpha: number, title: GroupTitle | null) {
    const h = this.workbench ? title : folderHeader({ x: sx, y: sy, w: sw, h: sh }, this.VW)
    const { ctx } = this, tint = this.tint(node)
    if (!h || h.w <= 0 || h.y + h.h < 0 || h.y > this.VH) return
    const hovered = !!this.mouse && this.mouse.x >= h.x && this.mouse.x <= h.x + h.w && this.mouse.y >= h.y && this.mouse.y <= h.y + h.h
    const active = hovered || this.selected === node
    const actions = node.virtual || !active || this.drag || this.layoutEditor.gesture?.moved ? [] : h.actions
    ctx.save(); ctx.globalAlpha = alpha
    if (title) {
      paintGroupTitle(ctx, node, title, active, tint, FONT, (text, width) => this.fitText(text, width), this.colors, this.language)
    } else {
      ctx.fillStyle = this.selected === node ? '#283632' : '#20282d'
      this.roundRect(h.x + 1, h.y + 1, h.w - 2, h.h - 1, 8); ctx.fill()
      ctx.fillRect(h.x + 1, h.y + h.h / 2, h.w - 2, h.h / 2)
      ctx.fillStyle = tint + (active ? '30' : '12'); ctx.fillRect(h.x + 1, h.y + h.h - 1, h.w - 2, 1)
      // A grip communicates that the whole header moves the group, not just its title.
      ctx.fillStyle = tint
      if (node.parent && (!node.virtual || this.layoutEditor.active)) {
        for (const dx of [12, 17]) for (const dy of [11, 16, 21]) { this.roundRect(h.x + dx, h.y + dy, 2, 2, 1); ctx.fill() }
      } else { this.roundRect(h.x + 12, h.y + 12, 4, 10, 2); ctx.fill() }
      const titleEnd = Math.min(h.x + h.w - 12, ...actions.map(a => a.x - 10))
      const available = Math.max(0, titleEnd - h.x - 30)
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `500 12px ${FONT}`
      const countSpace = available > 280 && node.bucketCount ? 110 : available > 140 ? 54 : 0
      const title = this.fitText(node.name, Math.max(0, available - countSpace))
      ctx.fillStyle = active ? '#e0e8e5' : '#b4c0c1'; ctx.fillText(title, h.x + 30, h.y + h.h / 2)
      const titleWidth = ctx.measureText(title).width
      if (countSpace) {
        ctx.fillStyle = '#92a6ae'; ctx.font = `10px ${FONT}`
        const label = node.state === 'loading' ? '加载中' : node.state === 'error' ? '读取失败'
          : node.bucketCount && countSpace > 54 ? `${node.childCount} 项 · ${node.bucketCount} 个分组` : `${node.childCount} 项`
        ctx.fillText(label, h.x + 38 + titleWidth, h.y + h.h / 2)
      }
    }
    for (const a of actions) {
      const enabled = !this.layoutEditor.interacting && (a.action === 'menu' || this.layoutEditor.active)
      const hover = this.mouse && this.mouse.x >= a.x && this.mouse.x <= a.x + a.w && this.mouse.y >= a.y && this.mouse.y <= a.y + a.h
      ctx.fillStyle = hover && enabled ? this.workbench ? this.colors.active : '#35483f' : '#ffffff06'
      this.roundRect(a.x, a.y, a.w, a.h, 5); ctx.fill()
      ctx.fillStyle = enabled ? this.workbench ? this.colors.text : '#d0e6dc' : '#657a7d'; ctx.font = `${a.action === 'menu' ? 17 : 11}px ${FONT}`
      ctx.textAlign = 'center'; ctx.fillText(a.action === 'menu' ? '···' : '自动整理', a.x + a.w / 2, a.y + a.h / 2)
    }
    this.drawnStack.push({ node, sx: h.x, sy: h.y, sw: h.w, sh: h.h, header: h })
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
      ctx.fillStyle = this.workbench ? this.colors.title : '#e2e9e9'; ctx.font = `500 ${fs}px ${FONT}`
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
      const media = child.entry && child.kind === 'file' && isPicture(child.fileType)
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

  private drawSheet(node: Node, doc: TextDoc | null, x: number, y: number, w: number, h: number) {
    const { ctx } = this, pad = Math.min(15, w * .075, h * .14), size = Math.min(13, Math.max(9, Math.round(w / 18)))
    const table = doc?.table
    const mark = w >= 116 ? size + 2 : 0
    ctx.save()
    assetPaper(ctx, x, y, w, h, this.dpr, false, this.colors)
    ctx.strokeStyle = this.colors.border; ctx.lineWidth = 1; ctx.stroke(); ctx.clip()
    ctx.textBaseline = 'top'; ctx.textAlign = 'left'; ctx.fillStyle = this.colors.text
    ctx.font = '600 ' + (size + 2) + 'px ' + FONT
    if (mark) pageMark(ctx, x + pad, y + pad, mark, isCsv(node.name), this.colors)
    const offset = mark ? mark + 5 : 0
    ctx.fillText(this.fitText(node.name, w - pad * 2 - offset), x + pad + offset, y + pad)
    ctx.font = size + 'px ' + FONT
    const columns = table ? Math.max(1, Math.min(5, table.headers.length, Math.floor((w - 2 * pad) / 45))) : 1
    const cell = (w - 2 * pad) / columns
    const step = size * 1.8
    const limit = Math.min(16, Math.ceil((h - pad - size * 3.45 - 3) / step))
    const prose = doc && !table && limit > 0 && /\.(?:md|markdown|txt)$/i.test(node.name)
      ? notePreview(doc.lines, cell - 4, limit, ctx) : undefined
    for (let i = 0; doc && i < limit; i++) {
      const top = y + pad + size * 2.45 + i * step
      if (prose) {
        if (i >= prose.length) break
        ctx.fillStyle = this.colors.body
        ctx.fillText(prose[i], x + pad, top)
        continue
      }
      const row = table ? (i === 0 ? table.headers : table.rows[i - 1]) : [doc.lines[i]]
      if (!row || (!table && row[0] == null)) break
      if (table && !i) {
        ctx.fillStyle = this.colors.table
        this.roundRect(x + pad - 3, top - 3, w - 2 * pad + 6, step - 1, 3)
        ctx.fill()
      } else if (table) {
        ctx.fillStyle = this.colors.border
        ctx.fillRect(x + pad, top + step - 4, w - 2 * pad, .75)
      }
      ctx.fillStyle = table && !i ? this.colors.tableInk : this.colors.body
      for (let k = 0; k < columns; k++)
        ctx.fillText(this.fitText((row[k] ?? '').slice(0, 100), cell - 4), x + pad + cell * k, top)
    }
    ctx.restore()
  }

  // Index only already loaded entries, on the first visible reference after a directory change.
  private links = { key: '', since: 0 }
  /** Light runs along the lines twice when they appear or change, then the canvas can rest. */
  private drawLinks(from: Hit[], to: Omit<Hit, 'node'> & { node?: Node }, t: number) {
    const sources = from.filter(f => f.node !== to.node)
    const key = sources.map(f => f.node.entry?.path).sort().join('\n')
    if (key !== this.links.key) this.links = { key, since: t }
    const age = t - this.links.since
    const pulse = !this.motionReduced && age < linkPulse * 2 ? age % linkPulse / linkPulse : undefined
    for (const file of sources) paintSeedLink(this.ctx, file, to, this.drawnFiles, this.colors.focus, pulse)
    if (pulse !== undefined && sources.length) this.frames.request()
  }

  private seedCover = (path: string) => {
    if (!this.loadedImages) {
      this.loadedImages = new Map()
      for (const dir of this.loadedDirs) for (const child of dir.children ?? []) {
        const file = child.entry
        if (file?.fileType === 'image') this.loadedImages.set(file.path.replaceAll('\\', '/'), file)
      }
    }
    if (!this.root?.entry) return
    const root = this.referenceRoot(this.root.entry.path).replaceAll('\\', '/').replace(/\/$/, '')
    return this.loadedImages.get(root + '/' + path)
  }

  /** During a zoom, intermediate frames may intersect dozens of unrelated images. */
  private outsideFlightTarget(node: Node) {
    if (!this.fly || this.fly.node !== node.parent) return false
    const { ox, oy, z } = this.fly.to
    const b = frameBox(node)
    const x = (b.x - ox) * z + this.VW / 2, y = (b.y - oy) * z + this.VH / 2
    return x >= this.VW || y >= this.VH || x + b.width * z <= 0 || y + b.height * z <= 0 ||
      Math.max(b.width, b.height) * z < this.cfg.thumb
  }

  private drawSeed(card: NonNullable<Entry['seed']>, name: string, rect: MediaRect, mode: 'card' | 'preview' | 'backdrop' | 'compact' = 'card') {
    const preview = mode === 'preview'
    const ref = card.kind !== 'audio' && card.coverPath && this.seedCover(card.coverPath)
    const settled = !this.fly && this.lastT - this.cameraChangedAt >= 140
    const foreground = settled && (mode === 'card' || mode === 'compact')
    const cover = ref ? (preview || (foreground && rect.w >= 196) ? this.thumbs.get(ref) : this.thumbs.peek(ref)) : null
    if (ref && !cover && foreground && rect.w >= 96 && rect.w < 196 && rect.h >= 50)
      this.requestGroupPreview(ref, rect.w)
    if (settled && !this.motionReduced && (mode === 'card' || preview) && rect.w >= 72 && rect.h >= 46 &&
        ['preparing', 'submitted', 'running'].includes(card.state)) this.frames.at(this.lastT + 40)
    paintSeed(this.ctx, card, name, rect, cover, mode === 'backdrop' || mode === 'compact' ? null : (text, width) => this.fitText(text, width),
      !this.motionReduced && settled, preview, this.language)
  }

  private drawResultStatus(node: Node, rect: MediaRect) {
    if (node.resultAt === undefined && !node.seedReveal) return
    if (!paintResultStatus(this.ctx, rect, node.resultAt, this.lastT, this.motionReduced, node.entry?.seedSlot?.manual))
      node.resultAt = undefined
    else if (node.resultAt !== undefined) {
      const fadeAt = node.resultAt + (this.motionReduced ? 1000 : 920)
      if (this.lastT < fadeAt) this.frames.at(fadeAt)
      else this.frames.request()
    }
  }

  private drawFile(node: Node, sx: number, sy: number, sw: number, sh: number, alpha: number) {
    if (Math.max(sw, sh) < (this.workbench ? .5 : 6)) return
    const { ctx } = this
    const type = node.fileType, entry = node.entry!
    const color = TYPE_COLOR[type]
    const media = isPicture(type)
    const detailSize = media ? Math.max(sw, sh) : sw
    const revision = media ? (node.mediaRevision ??= entryRevision(entry)) : ''
    const cachedPreview = media ? this.thumbs.peek(entry, revision) : null
    const knownMedia = media && node.mediaSize?.revision === revision
    const gesture = this.layoutEditor.gesture
    if (this.drag?.nodes.has(node) || ((gesture?.exit?.preview || gesture?.drop?.progress === 1) && gesture.drop?.moving.has(node))) alpha *= 0.3
    ctx.globalAlpha = alpha
    const register = (r: MediaRect) => {
      const hit: Hit = { node, sx: r.x, sy: r.y, sw: r.w, sh: r.h }
      this.drawnFiles.push(hit); this.drawnStack.push(hit)
      return hit
    }
    const frame = { x: sx, y: sy, w: sw, h: sh }
    // Below the preview request threshold there is nothing to crossfade.
    // Keep real artwork, known aspect ratios, seed transitions and hit targets.
    if (this.workbench && media && detailSize < OVERVIEW_PX && !cachedPreview &&
        !entry.seed && !entry.seedSlot && !node.seedReveal && (!knownMedia || !this.hires.peek(entry))) {
      node.mediaReveal = undefined
      const tile = knownMedia ? mediaBounds(frame, node.mediaSize!.width, node.mediaSize!.height) : frame
      paintOverviewTile(ctx, type, tile, this.colors.dark)
      register(tile)
      this.drawSelection(node, tile.x, tile.y, tile.w, tile.h)
      return
    }
    if (this.workbench && (entry.seed || type === 'audio')) {
      const rect = this.visibleRect(node, frame)
      if (rect.x > this.VW || rect.y > this.VH || rect.x + rect.w < 0 || rect.y + rect.h < 0) return
      const hit = register(rect)
      if (rect.w >= 100 && rect.h >= 60) assetPaper(ctx, rect.x, rect.y, rect.w, rect.h, this.dpr, this.selected === node, this.colors)
      if (entry.seed) {
        node.lastSeen = this.frameNo
        // Use the group's projected width so a wide draft and a narrow one
        // in the same overview don't compete with different amounts of text.
        const compact = entry.seed.state === 'draft' && this.selected !== node && this.previewable(hit) &&
          node.parent && node.parent.childCount >= 5 && node.parent.width * sw / (node.width * node.s) < 410
        this.drawSeed(entry.seed, entry.name, rect, compact ? 'compact' : 'card')
      } else {
        paintAudio(ctx, rect, entry.name, (text, width) => this.fitText(text, width))
        this.drawResultStatus(node, rect)
        this.drawPlay(hit, rect)
      }
      this.drawSelection(node, rect.x, rect.y, rect.w, rect.h)
      return
    }
    if (this.workbench && isTextual(type) && (sw < CODE_PX || type === 'text' && sw < 1100 || sh < 38)) {
      register(frame)
      const detail = detailOpacity(Math.min(sw, sh * 2), 76, 104)
      if (detail < 1) {
        ctx.globalAlpha = alpha * (1 - detail * detail)
        paintMiniPage(ctx, entry.name, frame, this.colors)
      }
      if (detail > 0) {
        const doc = this.texts.get(entry)
        ctx.globalAlpha = alpha * (1 - (1 - detail) ** 2)
        this.drawSheet(node, doc instanceof TextDoc ? doc : null, sx, sy, sw, sh)
      }
      ctx.globalAlpha = alpha
      this.drawSelection(node, sx, sy, sw, sh)
      return
    }
    const compact = this.workbench && media ? this.cfg.thumb : 40
    // Let rapid pinches pass without filling the queue with tiny previews.
    const small = this.workbench && media && detailSize < Math.max(compact, 55)
    const deferred = this.workbench && media && !cachedPreview &&
      (small || this.stackedFiles.has(node) || this.outsideFlightTarget(node))
    if (deferred && small && !this.fly && this.lastT - this.cameraChangedAt >= 140 && !this.stackedFiles.has(node))
      this.requestOverview(entry, detailSize)
    if ((!media || !this.workbench && !cachedPreview && !knownMedia) && detailSize < compact) {
      const r = frame
      if (this.workbench) paintOverviewTile(ctx, type, r, this.colors.dark)
      else {
        ctx.fillStyle = '#2a303a'; ctx.fillRect(sx, sy, sw, sh)
        ctx.fillStyle = color; ctx.globalAlpha = alpha * 0.7
        const d = Math.max(2, sw * 0.28)
        ctx.fillRect(sx + sw / 2 - d / 2, sy + sh / 2 - d / 2, d, d)
      }
      ctx.globalAlpha = alpha
      register(r)
      this.drawSelection(node, r.x, r.y, r.w, r.h)
      return
    }
    if (!media) register({ x: sx, y: sy, w: sw, h: sh })
    if (isTextual(type) && sw >= MINI_PX) {
      const doc = this.texts.get(entry)
      if (doc instanceof TextDoc) { this.drawText(node, doc, sx, sy, sw, sh, alpha); return }
    }
    if (!media && this.workbench) {
      ctx.save()
      assetPaper(ctx, sx, sy, sw, sh, this.dpr, false, this.colors)
      ctx.strokeStyle = this.colors.border; ctx.lineWidth = 1; ctx.stroke(); ctx.clip()
      const size = Math.min(44, sw * .24, sh * .28)
      const label = sw >= 72 && sh >= 68
      const info = sw >= 152 && sh >= 124
      const top = sy + (sh - size - (label ? 24 : 0) - (info ? 17 : 0)) / 2
      pageMark(ctx, sx + (sw - size) / 2, top, size, false, this.colors)
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      if (label) {
        ctx.fillStyle = this.colors.text
        ctx.font = '500 ' + Math.min(14, Math.max(10, sw / 14)) + 'px ' + FONT
        ctx.fillText(this.fitText(node.name, sw - 16), sx + sw / 2, top + size + 17)
      }
      if (info) {
        ctx.fillStyle = this.colors.body; ctx.font = '11px ' + FONT
        ctx.fillText((ext(node.name) || TYPE_LABEL[type]) + ' · ' + fmtSize(entry.size), sx + sw / 2, top + size + 36)
      }
      ctx.restore()
      this.drawSelection(node, sx, sy, sw, sh)
      return
    }
    if (!media) {
      this.roundRect(sx, sy, sw, sh, Math.min(6, sw * 0.04))
      // 层级 2：图标 + 类型色（音频、文档一直停在这一级，放大后多显示信息）
      ctx.fillStyle = this.workbench ? '#fff' : '#242a34'; ctx.fill()
      ctx.fillStyle = color
      const ic = Math.min(sw, sh) * 0.32
      this.roundRect(sx + sw / 2 - ic / 2, sy + sh / 2 - ic / 2 - (sw >= 70 ? sh * 0.06 : 0), ic, ic, ic * 0.2); ctx.fill()
      if (sw >= 200) {
        ctx.fillStyle = 'rgba(20,23,28,.8)'; ctx.font = `600 ${ic * 0.28}px ${MONO}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        ctx.fillText(ext(node.name), sx + sw / 2, sy + sh / 2 - sh * 0.06)
      }
      if (sw >= 70) {
        ctx.fillStyle = this.workbench ? '#415269' : '#b7bec9'; ctx.font = `${Math.max(9, Math.min(16, sw * 0.08))}px ${FONT}`
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'
        ctx.fillText(this.fitText(node.name, sw - 12), sx + sw / 2, sy + sh - Math.max(5, sh * 0.06))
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
    const pixels = detailSize * this.dpr
    const settled = !this.fly && this.lastT - this.cameraChangedAt >= 140
    const highResolution = type === 'image' && pixels >= HIRES_PX && !deferred
    if (highResolution || (this.workbench && type === 'image' && !cachedPreview && knownMedia)) {
      // An original drawn from its address would keep the picture from being read back.
      const img = highResolution && settled && cachedPreview && !this.unseen ? this.hires.get(entry) : this.hires.peek(entry)
      if (img) { src = img; iw = img.naturalWidth; ih = img.naturalHeight }
    }
    if (!src && !deferred) {
      const preview = (highResolution || detailSize < OVERVIEW_PX) && cachedPreview ? cachedPreview
        : this.thumbs.get(entry, settled && !highResolution ? pixels : Math.min(pixels, 320))
      if (preview) { src = preview; iw = preview.width; ih = preview.height }
    }
    if (iw && ih && (node.mediaSize?.revision !== revision || iw > node.mediaSize.width ||
        (iw === node.mediaSize.width && ih !== node.mediaSize.height)))
      node.mediaSize = { revision, width: iw, height: ih }
    const dimensions = node.mediaSize?.revision === revision ? node.mediaSize : null
    let image = dimensions ? mediaBounds(frame, dimensions.width, dimensions.height)
      : this.workbench && entry.seedSlot ? mediaBounds(frame, node.seedRatio!, 1) : frame
    // Hold the last painted recipe until the first drawable frame, without
    // requesting offscreen media or retaining failed placeholders indefinitely.
    let reveal = 1, sharpness = 1
    if (entry.seedSlot && node.seedReveal) {
      node.mediaReveal = undefined
      const t = this.lastT, transition = node.seedReveal
      reveal = advanceSeedReveal(transition, t, this.frameNo, !!src, this.motionReduced)
      node.resultAt = transition.start
      if (reveal < 1) {
        if (transition.start === undefined) this.frames.at(transition.expires)
        else this.frames.request()
      }
      if (reveal < 1) {
        image = revealBounds(frame, transition, image)
        if (image.w >= 100 && image.h >= 60)
          assetPaper(ctx, image.x, image.y, image.w, image.h, this.dpr, this.selected === node, this.colors)
        ctx.globalAlpha = alpha * (1 - reveal ** 4)
        this.drawSeed(transition.card, entry.seedSlot.name, image, 'backdrop')
        ctx.globalAlpha = alpha
        if (!src) {
          const hit = register(image)
          this.drawResultStatus(node, image)
          if (type === 'video') this.drawPlay(hit, image)
          this.drawSelection(node, image.x, image.y, image.w, image.h)
          return
        }
      } else node.seedReveal = undefined
    }
    if (this.workbench && !node.seedReveal) {
      const upgrading = highResolution && cachedPreview && src === cachedPreview
      if (this.motionReduced) node.mediaReveal = undefined
      else if (!src || upgrading || node.mediaReveal) {
        const transition = node.mediaReveal ??= new MediaReveal()
        const level = highResolution && cachedPreview ? upgrading ? 'preview' : 'original' : 'single'
        if (!transition.update(this.frameNo, this.lastT, revision, image.w / image.h, !!src, level))
          node.mediaReveal = undefined
        sharpness = transition.sharpness
        if (src && (transition.opacity < 1 || sharpness < 1)) this.frames.request()
        if (src && transition.opacity < 1) {
          reveal = transition.opacity
          ctx.globalAlpha = alpha * (1 - reveal * reveal)
          paintOverviewTile(ctx, type, mediaBounds(frame, transition.aspect, 1))
          ctx.globalAlpha = alpha
        }
      }
      if (deferred && !src) {
        paintOverviewTile(ctx, type, image)
        register(image)
        this.drawSelection(node, image.x, image.y, image.w, image.h)
        return
      }
    }
    const { x, y, w, h } = image
    const imageHit = register(image)
    const caption = mediaCaption(image)
    // A visible filename remains clickable, but does not enlarge the image's selection.
    const mouseOver = (r: MediaRect) => !!this.mouse && this.mouse.x >= r.x && this.mouse.x <= r.x + r.w && this.mouse.y >= r.y && this.mouse.y <= r.y + r.h
    const emphasized = mouseOver(image) || mouseOver(caption) || this.selected === node
    // At overview scale a fixed-height caption can obscure the next row.
    const threshold = this.workbench && !this.multiple.has(node) ? 150 : 84
    const readable = emphasized || (Math.max(w, h) >= threshold && w >= 44)
    if (this.workbench && (this.showCaptions || emphasized) && readable && this.hoverPreview?.node !== node) {
      const opacity = emphasized ? 1 : detailOpacity(Math.max(w,h), threshold, threshold + 32)
      if (opacity > 0) this.captions.push({ node, image, alpha: alpha * (node.seedReveal ? reveal : 1) * opacity, emphasized })
    }
    const showLabel = !this.workbench && readable
    if (showLabel) this.drawnStack.push({ node, sx: caption.x, sy: caption.y, sw: caption.w, sh: caption.h })
    ctx.save()
    ctx.globalAlpha = alpha * reveal
    if (src && iw && ih) {
      ctx.save()
      if (!this.workbench || node.seedReveal || assetRadius(w, h) > .6 || detailSize >= OVERVIEW_PX) {
        if (this.workbench && !node.seedReveal && w >= 100 && h >= 60) assetPaper(ctx, x, y, w, h, this.dpr, emphasized, this.colors)
        else this.roundRect(x, y, w, h, this.workbench ? assetRadius(w, h) : Math.min(3, w * .025))
        ctx.clip()
      }
      if (sharpness < 1 && cachedPreview) {
        ctx.globalAlpha = alpha * reveal * (1 - sharpness ** 4)
        ctx.drawImage(cachedPreview, x, y, w, h)
        ctx.globalAlpha = alpha * reveal * sharpness
      }
      if (node.seedReveal) paintRevealingFrame(ctx, src, iw, ih, image)
      else ctx.drawImage(src, x, y, w, h)
      ctx.globalAlpha = alpha * reveal
      if (this.workbench && w >= 80) {
        ctx.strokeStyle = '#1026411c'
        ctx.lineWidth = 1.5
        ctx.stroke()
      }
      ctx.restore()
    } else if (this.workbench) {
      paintOverviewTile(ctx, type, image)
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
      } else if (!this.workbench) {
        const r = Math.max(7, Math.min(22, w * .06)), bx = x + r + 6, by = y + h - r - 6
        ctx.fillStyle = '#0008'; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = '#fffffff0'; ctx.beginPath()
        ctx.moveTo(bx - r * .3, by - r * .45); ctx.lineTo(bx + r * .5, by); ctx.lineTo(bx - r * .3, by + r * .45); ctx.fill()
      }
    }
    if (this.workbench) {
      ctx.globalAlpha = alpha
      this.drawResultStatus(node, image)
      if (type === 'video') this.drawPlay(imageHit, image)
    }
    if (showLabel) {
      ctx.fillStyle = emphasized ? '#e0e8e5' : '#a4b0b5'; ctx.font = `11px ${FONT}`
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      const left = Math.max(x, 0), right = Math.min(x + w, this.VW)
      ctx.fillText(this.fitText(nodeTitle(node.name), Math.max(0, right - left)), left, caption.y + caption.h / 2)
    }
    ctx.restore()
    this.drawSelection(node, x, y, w, h)
  }

  private drawPlay(hit: Hit, rect: MediaRect) {
    const entry = hit.node.entry
    if (!entry || !canPlay(entry)) return
    const button = playButton(rect, entry.fileType === 'audio')
    if (!button) return
    hit.play = button
    paintPlay(this.ctx, button, !!this.mouse && overPlay(button, this.mouse))
  }

  private previewable(hit: Hit | null): boolean {
    if (!hit || !this.workbench || !hit.node.entry) return false
    if (hit.node.entry.seed) return hit.sw < 196 || hit.sh < 104
    return isPicture(hit.node.fileType) && Math.max(hit.sw, hit.sh) < 132
  }

  /** A deliberate hover loads just one small thumbnail, never an entire row. */
  private drawHoverPreview(hit: Hit | null, time: number) {
    if (!hit || !this.previewable(hit) || this.fly || this.layoutEditor.interacting || this.spaceHeld ||
        this.handTool || this.selected === hit.node || this.multiple.size || this.suspended) {
      this.hoverPreview = undefined
      return
    }
    if (this.hoverPreview?.node !== hit.node) this.hoverPreview = { node: hit.node, since: time }
    if (time - this.hoverPreview.since < 300) {
      this.frames.at(this.hoverPreview.since + 300)
      return
    }
    const seed = hit.node.entry!.seed
    const thumb = seed ? null : this.thumbs.get(hit.node.entry!)
    if (!seed && (!thumb?.width || !thumb.height)) return
    const tile = { x: hit.sx, y: hit.sy, w: hit.sw, h: hit.sh }
    const box = previewBox(tile, this.VW, this.VH, thumb ? thumb.width / thumb.height : 16 / 9)
    if (!box) return
    const { x, y, w, h, imageW, imageH } = box
    const { ctx } = this
    ctx.save()
    ctx.strokeStyle = this.colors.focus
    ctx.lineWidth = 1.5
    this.roundRect(tile.x - 2, tile.y - 2, tile.w + 4, tile.h + 4, 4)
    ctx.stroke()
    ctx.fillStyle = this.colors.paper
    ctx.shadowColor = '#142b4833'
    ctx.shadowBlur = 16
    ctx.shadowOffsetY = 4
    this.roundRect(x, y, w, h, 11)
    ctx.fill()
    ctx.shadowColor = 'transparent'
    const left = x + (w - imageW) / 2
    ctx.save()
    this.roundRect(left, y + 6, imageW, imageH, Math.min(7, imageW / 4, imageH / 4))
    ctx.clip()
    if (seed) this.drawSeed(seed, hit.node.name, { x: left, y: y + 6, w: imageW, h: imageH }, 'preview')
    else if (thumb) ctx.drawImage(thumb, left, y + 6, imageW, imageH)
    ctx.restore()
    ctx.fillStyle = this.colors.text
    ctx.font = `500 12px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const name = seed ? nodeTitle(hit.node.name) : hit.node.name
    ctx.fillText(this.fitText(name, w - 16), x + w / 2, y + h - 16)
    ctx.restore()
  }

  /** 刚移动过来：外发光渐隐 */
  private drawFlash(node: Node, sx: number, sy: number, sw: number, sh: number) {
    if (node.flashAt === -Infinity) return
    this.frames.request()
    const f = (now() - node.flashAt) / FLASH_MS
    if (f >= 1) { node.flashAt = -Infinity; return }
    const { ctx } = this
    if (this.workbench) {
      const progress = Math.min(1, f * 2)
      if (progress === 1) { node.flashAt = -Infinity; return }
      const pad = this.motionReduced ? 4 : 3 + 5 * (1 - progress) ** 3
      const [x, y, w, h] = this.clampRect(sx - pad, sy - pad, sw + pad * 2, sh + pad * 2)
      ctx.save()
      ctx.globalAlpha = this.motionReduced ? .55 : (1 - progress) ** 2
      this.roundRect(x, y, w, h, Math.min(10, sw * .04) + pad)
      ctx.fillStyle = this.colors.focus + '11'; ctx.fill()
      ctx.strokeStyle = this.colors.focus + 'a6'; ctx.lineWidth = 1.5; ctx.stroke()
      ctx.restore()
      return
    }
    ctx.save(); ctx.globalAlpha = 1 - f
    ctx.shadowColor = ACCENT; ctx.shadowBlur = 24
    ctx.strokeStyle = ACCENT; ctx.lineWidth = 3
    const [x, y, w, h] = this.clampRect(sx - 3, sy - 3, sw + 6, sh + 6)
    this.roundRect(x, y, w, h, Math.min(10, sw * 0.04) + 3); ctx.stroke()
    ctx.restore()
  }

  private drawSelection(node: Node, sx: number, sy: number, sw: number, sh: number) {
    const { ctx } = this
    if (this.workbench && !node.parent) return
    if (this.fileAccents?.size && node.entry && sw > 32 && sh > 24 && !this.motionReduced) {
      const mark = this.fileAccents.get(node.entry.path)
      if (mark?.glow && this.selected !== node) {
        ctx.save()
        ctx.globalAlpha = mark.glow * .72
        ctx.strokeStyle = mark.kind === 'added' ? '#2b9c82' : '#648ec3'
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.roundRect(sx - 2, sy - 2, sw + 4, sh + 4, Math.min(9, sh * .13))
        ctx.stroke()
        ctx.restore()
      }
    }
    this.drawFlash(node, sx, sy, sw, sh)
    if (this.workbench && node.entry && !node.entry.seed && !node.entry.seedSlot && !this.layoutEditor.interacting && !this.drag) {
      const mark = this.taskChanges.get(node.entry.path, node.expanded, this.lastT)
      if (mark) {
        const fadeAt = mark.until - (this.motionReduced ? 0 : 700)
        if (this.lastT < fadeAt) this.frames.at(fadeAt)
        else this.frames.request()
        paintTaskChange(ctx, mark, { x: sx, y: sy, w: sw, h: sh }, this.lastT, this.motionReduced, FONT)
      }
    }
    if (node !== this.selected && !this.multiple.has(node)) return
    const g = this.layoutEditor.gesture
    if (this.drag?.nodes.has(node) || ((g?.exit?.preview || g?.drop?.progress === 1) && g.drop?.moving.has(node))) return
    if (this.marquee && !this.marquee.additive && this.mouse && this.marquee.dragged(this.mouse)) return
    ctx.save(); ctx.globalAlpha = 1
    const drag = this.layoutEditor.gesture
    if (this.workbench && node.kind === 'file' && drag?.moved && drag.peers.length === 1 && !drag.resize && !drag.exit?.preview) {
      ctx.shadowColor = '#123b3952'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4
    }
    ctx.strokeStyle = this.workbench ? this.colors.focus : ACCENT
    ctx.lineWidth = this.workbench ? node.kind === 'file' ? 2 : 1.25 : 1.5
    const radius = this.workbench && node.kind === 'file' ? assetRadius(sw, sh) : Math.min(7, sw * .04)
    const gap = this.workbench && node.kind === 'file' ? (Math.min(sw, sh) >= 48 ? 2.5 : 1.5) : 1
    this.roundRect(sx - gap, sy - gap, sw + gap * 2, sh + gap * 2, radius + gap); ctx.stroke()
    ctx.restore()
  }

  // A texture has no individual draw calls. Expose only the selected items to
  // overlays, keeping the other compressed folders off the per-frame hit list.
  private drawOverviewSelection(node: Node) {
    if (node.kind !== 'file') return
    let group: Node | null = null
    for (let dir = node.parent; dir; dir = dir.parent) if (!dir.expanded) group = dir
    if (!group || !this.drawnDirs.some(h => h.node === group)) return
    const { x, y, w, h } = this.visibleRect(node, this.screenRect(node))
    if (x > this.VW || y > this.VH || x + w < 0 || y + h < 0) return
    this.drawnFiles.push({ node, sx: x, sy: y, sw: w, sh: h })
    this.drawSelection(node, x, y, w, h)
  }

  private drawFileHover(hit: Hit) {
    if (this.handTool || this.spaceHeld || this.layoutEditor.interacting || this.selected === hit.node ||
        this.multiple.has(hit.node) || Math.max(hit.sw, hit.sh) < FILE_HIT_PX) return
    const { ctx } = this
    const { sx, sy, sw, sh } = hit
    const radius = assetRadius(sw, sh)
    ctx.save()
    ctx.globalAlpha = 1
    ctx.lineWidth = 1
    ctx.strokeStyle = this.colors.focus + '99'
    this.roundRect(sx - 1.5, sy - 1.5, sw + 3, sh + 3, radius + 1.5)
    ctx.stroke()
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
    const sheet = this.workbench && doc.table ? this.colors : undefined
    this.roundRect(kx, ky, kw, kh, this.workbench ? assetRadius(sw, sh) : Math.min(6, sw * 0.04)); ctx.clip()
    ctx.fillStyle = sheet ? sheet.paper : '#1b1f26'; ctx.fillRect(kx, ky, kw, kh)
    if (doc.table) drawCsvPreview(ctx, doc, sx, sy, sw, ch, sheet)
    else if (code) this.drawCode(node, doc, sx, sy, sw, ch)
    else {
      const pad = Math.max(2, sw * 0.03)
      if (doc.bitmap) ctx.drawImage(doc.bitmap, sx + pad, sy + pad, sw - pad * 2, ch - pad * 2)
      if (sw >= LABEL_PX) this.drawLabels(node, doc, sx + pad, sy + pad, sw - pad * 2, ch - pad * 2)
    }
    // 底部名字栏
    const by = sy + ch
    ctx.fillStyle = sheet ? sheet.stripe : '#242a34'; ctx.fillRect(kx, by, kw, barH)
    ctx.fillStyle = sheet ? sheet.mark : TYPE_COLOR[node.fileType]; ctx.fillRect(sx, by, Math.max(3, sw * 0.012), barH)
    const fs = Math.max(10, Math.min(14, barH * 0.5, sw * 0.075))
    const vx0 = Math.max(sx, 0), vx1 = Math.min(sx + sw, this.VW), vw = vx1 - vx0
    const meta = vw >= 220 ? doc.table ? `${doc.table.rows.length}${doc.truncated ? '+' : ''} 条 · ${doc.table.headers.length} 列` : `${doc.lines.length}${doc.truncated ? '+' : ''} 行` : ''
    ctx.textBaseline = 'middle'
    let metaW = 0
    if (meta) { ctx.font = `${fs * 0.85}px ${MONO}`; metaW = ctx.measureText(meta).width + 12 }
    ctx.fillStyle = sheet ? sheet.text : '#e6e9ee'; ctx.font = `${fs}px ${FONT}`; ctx.textAlign = 'left'
    ctx.fillText(this.fitText(node.name, vw - 22 - metaW), vx0 + 12, by + barH / 2)
    if (meta) { ctx.fillStyle = sheet ? sheet.body : '#8b94a3'; ctx.font = `${fs * 0.85}px ${MONO}`; ctx.textAlign = 'right'; ctx.fillText(meta, vx1 - 10, by + barH / 2) }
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
    this.frames.request()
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
  setScroll(path: string, line: number) {
    const n = this.findLoaded(path)
    if (n && n.scroll !== Math.max(0, line)) { n.scroll = Math.max(0, line); this.frames.request() }
  }

  // ---------- 面包屑 ----------
  // In file views the explicit destination wins over the folder under the
  // camera center. Resizes and reflows must not change the open directory.
  private directoryAnchor: Node | null = null
  set directoryMode(enabled: boolean) {
    if (!enabled) this.directoryAnchor = null
    else if (this.root && !this.directoryAnchor) {
      this.directoryAnchor = this.currentPath().findLast(n => !n.virtual) ?? this.root
    }
    this.lastCrumbKey = ''
    this.frames.request()
  }

  private currentPath(): Node[] {
    if (this.directoryAnchor) {
      while (this.directoryAnchor && !this.attached(this.directoryAnchor)) {
        this.directoryAnchor = this.directoryAnchor.parent
      }
      if (this.directoryAnchor) return this.ancestors(this.directoryAnchor).filter(n => !n.virtual)
    }
    const VW = this.VW
    let c = { ...this.cam }
    if (c.anchor.kind === 'file') c = this.toParent(c)
    while (c.anchor.parent && !(c.ox >= c.anchor.originX && c.ox <= c.anchor.originX + c.anchor.width && c.oy >= c.anchor.originY && c.oy <= c.anchor.originY + c.anchor.height)) c = this.toParent(c)
    const path = this.ancestors(c.anchor)
    for (;;) {
      const a = c.anchor
      if (a.state !== 'loaded') break
      const hit = this.childAt(a, c.ox, c.oy)
      if (!hit || hit.kind !== 'dir') break
      // A tall folder can fill the usable height while occupying very little width.
      // Use the same fit as directory navigation, including the workspace toolbar.
      const threshold = this.workbench ? this.fitZ(hit) * 0.98 : VW * 0.45 / hit.width
      if (c.z * hit.s < threshold) break
      c = this.toChild(c, hit); path.push(hit)
    }
    return path
  }

  // ---------- 飞行动画 ----------
  /** 飞到 node；to 是 node 自身坐标系里的目标相机，默认适配视口 */
  flyTo(node: Node, to = this.fitView(node), zoomStep = false) {
    this.motion.cancel()
    let from = this.camInFrame(this.cam, node)
    // Across many nested scales, interpolating huge offsets loses the entire
    // destination. Land locally instead of flying through unrenderable scales.
    const ratio = from.z / to.z
    if (!(ratio >= 1e-6 && ratio <= 1e6) ||
        Math.hypot(from.ox - to.ox, from.oy - to.oy) * to.z > 1e9) {
      from = { anchor: node, ...to, z: to.z * (ratio > 1 ? 1.18 : .84) }
    }
    const dist = Math.abs(Math.log(to.z / from.z)) + Math.hypot(from.ox - to.ox, from.oy - to.oy) * from.z / this.VW
    const reduce = this.motionReduced
    const dur = reduce ? 1 : zoomStep ? 160 : Math.min(1100, 350 + dist * 160)
    this.fly = { node, from, to, t0: now(), dur, zoomStep }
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
    const canReturnToOrigin = !!(this.backViews.at(-1)?.delivery && this.backViews.at(-2)?.delivery)
    return { canReturnToOrigin, canBack: this.backViews.length > 0, canForward: this.forwardViews.length > 0, moving: !!this.fly || !!this.drag, dir: this.currentDir() }
  }

  private lastNavigation?: CanvasEngine['navigation']
  /** Called throughout a pan or zoom, so stay silent until something in it is different. */
  private publishNavigation() {
    const next = this.navigation, last = this.lastNavigation
    if (last && (Object.keys(next) as (keyof typeof next)[]).every(key => next[key] === last[key])) return
    this.lastNavigation = next
    this.cb.onNavigation?.(next)
  }

  /** Explicit directory jumps remember the exact previous camera, including pan and zoom. */
  private navigateTo(node: Node, to = this.fitView(node), delivery = false) {
    const before = this.captureView(), local = this.camInFrame(before.cam, node)
    if (Math.abs(local.z / to.z - 1) > 0.001 || Math.hypot(local.ox - to.ox, local.oy - to.oy) * to.z > 1) {
      before.delivery = delivery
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
    this.forwardViews.push({ ...this.captureView(), delivery: view.delivery }); this.restoreView(view)
  }

  /** Collapse consecutive delivery jumps into one flight, keeping each step available via Forward. */
  endDeliveryReview() {
    this.pruneHistory()
    if (!this.backViews.at(-1)?.delivery) return
    this.closeReader()
    let origin = this.captureView()
    while (this.backViews.at(-1)?.delivery) {
      this.forwardViews.push({ ...origin, delivery: true })
      origin = this.backViews.pop()!
    }
    this.restoreView(origin)
  }

  forward() {
    if (!this.root) return
    this.pruneHistory()
    const view = this.forwardViews.pop()
    if (!view) return
    this.backViews.push({ ...this.captureView(), delivery: view.delivery }); this.restoreView(view)
  }

  private mediaDimensions(n: Node) {
    if (n.kind !== 'file' || !n.entry || !isPicture(n.entry.fileType)) return null
    return n.mediaSize?.revision === entryRevision(n.entry) ? n.mediaSize : this.thumbs.peek(n.entry)
  }

  private visibleRect(n: Node, frame: MediaRect) {
    const size = this.mediaDimensions(n)
    if (size) {
      const image = mediaBounds(frame, size.width, size.height)
      return n.seedReveal && n.seedReveal.frame === this.frameNo ? revealBounds(frame, n.seedReveal, image) : image
    }
    if (this.workbench && n.entry?.seed) return seedBounds(frame, n.entry.seed)
    if (this.workbench && n.entry?.seedSlot) return mediaBounds(frame, seedAspect(n.fileType, n.entry.seedSlot.aspectRatio), 1)
    return frame
  }

  private createAlignment(moving: (Node | NoteNode)[]) {
    const parent = moving[0].parent
    if (!this.workbench || !this.snapToNodes || !parent?.children) return
    const { ox, oy, z } = this.camInFrame(this.cam, parent)
    const w = this.VW / z, h = this.VH / z
    const selected = new Set<unknown>(moving)
    const bounds = (node: Node | NoteNode) => {
      if (isNote(node)) return this.seenRect(node)
      const box = frameBox(node)
      const frame = { x: box.x, y: box.y, w: box.width, h: box.height }
      return node.kind === 'dir' ? { ...frame, folder: true } : this.visibleRect(node, frame)
    }
    const box = selectionBounds(moving.map(bounds))
    const usable = (r: MediaRect) => Math.max(r.w, r.h) * z >= 28
    if (!usable(box)) return
    // What is inside an area moves along with it and is no place to align to.
    const own = this.layoutEditor.gesture?.riders
    own?.forEach(n => selected.add(n))
    const targets = parent.children.filter(n => !selected.has(n) && !this.stackedFiles.has(n)).map(bounds).filter(usable)
    const gutter = moving.every(n => !isNote(n) && n.kind === 'dir') ? folderGutter(this.fitZ(parent)) : undefined
    if (targets.length) return new DragAlignment(box, targets, z, { x: ox - w / 2, y: oy - h / 2, w, h }, gutter)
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

  private visibleGeneration(dir: Node, time: number) {
    if (!this.workbench || this.multiple.size || this.drag || this.layoutEditor.interacting) return
    const selected = this.selected
    const folder = selected?.kind === 'dir' ? selected
      : selected?.entry?.seed || selected?.entry?.seedSlot ? selected.parent : null
    const group = folder?.generation
    if (group && group.items.length > 1 && this.drawnDirs.some(h => h.node === folder)) return group
    if (dir.generation?.active) return dir.generation
    let recent: GenerationGroup | undefined
    for (const { node } of this.drawnDirs) {
      if (node.generation?.active) return node.generation
      if (node.generation && node.generation.visibleUntil > time) recent = node.generation
    }
    return recent
  }

  private generationHover?: Node
  private generationNode(folderId: number, itemId: number) {
    for (const dir of this.loadedDirs) {
      if (dir.id !== folderId || !dir.generation) continue
      const child = dir.children?.find(c => c.id === itemId)
      return child?.entry?.seed || child?.entry?.seedSlot ? child : undefined
    }
  }

  highlightGeneration(folderId: number, itemId?: number) {
    this.frames.request()
    this.generationHover = itemId === undefined ? undefined : this.generationNode(folderId, itemId)
  }

  focusGeneration(folderId: number, itemId: number) {
    if (this.layoutEditor.interacting || this.drag || this.suspended) return
    const child = this.generationNode(folderId, itemId)
    if (!child) return
    this.focusFile(child)
    this.select(child)
  }

  /** 保留可读的目录全景，否则聚焦可见内容，长图与文件名也完整留在视口内。 */
  private focusFile(file: Node, delivery = false) {
    this.navigateTo(file.parent!, this.focusDestination(file, FOCUS_PX), delivery)
  }

  // A shot is a viewing relationship, not a multi-selection. Frame the companion
  // only when both files remain readable, without loading a second directory tree.
  private focusShot(file: Node, other?: Node) {
    const dir = file.parent!
    const area = focusArea(this.VW, this.VH - this.bottomInset, 22)
    const local = (node: Node) => {
      const frame = this.camInFrame({anchor:dir,ox:0,oy:0,z:1},node)
      return this.visibleRect(node,{
        x:(node.originX-frame.ox)*frame.z, y:(node.originY-frame.oy)*frame.z,
        w:node.width*frame.z, h:node.height*frame.z,
      })
    }
    const targets = [file]
    let destination = this.focusDestination(file, FOCUS_PX)
    if (other && other !== file && other.kind === 'file' && this.attached(other)) {
      const main = local(file), peer = local(other)
      const box = selectionBounds([main,peer])
      const pair = focusCamera(box, area, this.VW, this.VH, FOCUS_PX * 2)
      if (Math.max(main.w,main.h)*pair.z >= 150 && Math.max(peer.w,peer.h)*pair.z >= 100) {
        destination = pair
        targets.push(other)
      }
    }
    const legible = targets.every(node => {
      const r = this.visibleRect(node, this.screenRect(node))
      return Math.max(r.w,r.h) >= (node === file ? 180 : 100) && withinFocusArea(r,area)
    })
    if (!this.fly && legible) {
      this.motion.cancel()
      for (const target of targets) target.flashAt = now()
    } else {
      this.navigateTo(dir, destination, true)
      if (this.fly) this.fly.spotlight = targets
    }
    this.select(file)
  }

  /** 路径跳转：从根开始逐级加载，穿过自动分组，最后飞过去。 */
  async reveal(target: string, { delivery = false, shot }: {
    delivery?: boolean
    shot?: { companion?: string; current: () => boolean }
  } = {}): Promise<string | null> {
    const node = await this.walkTo(target, shot?.current)
    if (shot && !shot.current()) return null
    if (typeof node === 'string') return node
    if (!node) return null
    if (node.kind === 'file') {
      if (shot) {
        // Use cached dimensions, the projected seed ratio or the node's frame.
        // A missing video poster must never block navigation on browser decoding.
        const peer = shot.companion ? this.findLoaded(shot.companion) : null
        for (const item of [node,peer]) {
          if (item?.entry && isPicture(item.entry.fileType)) this.thumbs.get(item.entry)
        }
        this.focusShot(node,peer ?? undefined)
        return null
      }
      // A path can reach a picture before it has ever been drawn. Resolve its
      // thumbnail dimensions first, so the initial jump uses the visible image.
      if (node.entry && ['image', 'video'].includes(node.entry.fileType ?? '') && !this.mediaDimensions(node)) {
        const root = this.root, revision = entryRevision(node.entry)
        const [size] = await this.thumbs.prepare([node.entry])
        if (this.disposed || this.root !== root || !this.attached(node)) return null
        if (size && entryRevision(node.entry) === revision) node.mediaSize = { revision, ...size }
      }
      this.focusFile(node, delivery); this.select(node)
    }
    else if (!shot) this.navigateTo(node, undefined, delivery)
    return null
  }

  /** 从根开始逐级加载，穿过自动分组，找到 target 对应的节点；失败返回原因 */
  private async walkTo(target: string, current?: () => boolean): Promise<Node | string | null> {
    this.activeWalks++
    try { return await this.walkPath(target, current) }
    finally { this.activeWalks-- }
  }

  private async walkPath(target: string, current?: () => boolean, retry = true): Promise<Node | string | null> {
    const root = this.root
    if (!root) return '还没有打开素材库'
    if (!under(root.entry!.path, target)) return '不在当前素材库内'
    let node = root
    // Scope prefetched layouts to this navigation only. A watcher event
    // invalidates unconsumed snapshots, even for directories not yet opened.
    const snapshots = new Map<string, DirectorySnapshot>()
    let epoch = this.directoryEpoch
    const branch = this.source.readBranch && (async (path: string) => {
      if (epoch !== this.directoryEpoch) snapshots.clear()
      if (!snapshots.has(path) && target.startsWith(path + '/') && target.slice(path.length + 1).includes('/')) {
        epoch = this.directoryEpoch
        const batch = await this.source.readBranch!(path, target).catch(() => [])
        if (epoch !== this.directoryEpoch) return
        for (const item of batch) snapshots.set(item.path, item)
      }
      return snapshots.get(path)
    })
    const matches = (entry:Entry) => under(entry.path,target) || (!!current && entry.seedSlot?.path === target)
    while (node.entry?.path !== target && !(current && node.entry?.seedSlot?.path === target)) {
      node.opened = true
      if (!(await this.load(node, branch))) return `无法读取「${node.name}」`
      if (this.root !== root || this.disposed || (current && !current())) return null
      let next = node.children!.find(c => c.entry ? matches(c.entry) : c.items?.some(matches))
      if (!next && node.canvasIndex && this.source.regions) {
        const index = node.canvasIndex
        const rank = await this.source.regions.position(target, index).catch(() => null)
        if (this.root !== root || this.disposed || (current && !current())) return null
        if (rank !== null && node.canvasIndex === index)
          next = node.children!.find(c => containsRank(c.region, rank))
        else if (retry) {
          await this.refresh([node.entry!.path])
          if (this.root !== root || this.disposed || (current && !current())) return null
          return this.walkPath(target, current, false)
        }
      }
      if (!next) {
        // The receipt can beat the filesystem watcher. Retry just the stale branch once.
        const dir = node.virtual ? node.realDir : node
        if (current && retry && dir?.entry) {
          await this.refresh([dir.entry.path])
          if (this.root !== root || this.disposed || !current()) return null
          return this.walkPath(target,current,false)
        }
        return '画布里没有这一项（可能是隐藏文件）'
      }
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
    if (this.mediaDimensions(n) || (this.workbench && (n.entry?.seed || n.entry?.seedSlot))) {
      const image = this.visibleRect(n, frame)
      return { ...image, kind: n.kind, expanded: n.expanded, labelY: mediaCaption(image).y }
    }
    return { ...frame, kind: n.kind, expanded: n.expanded }
  }

  visibleSelection(path: string) {
    if (this.suspended || this.drag || this.layoutEditor.gesture?.moved || this.selected?.entry?.path !== path) return null
    const hit = this.drawnFiles.findLast(f => f.node === this.selected)
    return hit && { x: hit.sx, y: hit.sy, w: hit.sw, h: hit.sh }
  }

  // Limit placement checks to already drawn artwork. No folder walks or reads.
  coversNeighbor = ({ x, y, w, h }: MediaRect) => this.drawnFiles.some(hit =>
    hit.node !== this.selected && hit.sx < x + w && hit.sx + hit.sw > x && hit.sy < y + h && hit.sy + hit.sh > y)

  /** 让节点完整可见并达到目标长边；已经满足就不动。 */
  private focusNode(n: Node, minPx: number) {
    const r = this.visibleRect(n, this.screenRect(n))
    const area = focusArea(this.VW, this.VH - this.bottomInset, n.kind === 'file' ? 22 : 0)
    if (Math.max(r.w, r.h) >= minPx && withinFocusArea(r, area)) return
    const dir = n.parent
    if (!dir) { this.flyTo(n); return }
    this.flyTo(dir, this.focusDestination(n, minPx))
  }

  /** Keep a creation point in the directory's coordinate space while the camera moves. */
  seedAnchor(dir: string, clientX: number, clientY: number) {
    const node = this.findLoaded(dir)
    if (!node || node.kind !== 'dir' || this.suspended) return
    const rect = this.canvas.getBoundingClientRect(), local = this.camInFrame(this.cam, node)
    const x = local.ox + (clientX - rect.left - this.VW / 2) / local.z
    const y = local.oy + (clientY - rect.top - this.VH / 2) / local.z
    const width = Math.min(390, Math.max(50, 290 / local.z))
    return this.createSeedAnchor(node, { x, y, width })
  }

  seedBeside(path: string) {
    const file = this.findLoaded(path), node = file?.parent
    if (!file || !node?.entry || this.suspended || !this.layoutEditor.active) return
    const c = this.camInFrame(this.cam, node)
    const source = frameBox(file)
    const viewport = {
      x: c.ox - (this.VW / 2 - 12) / c.z, y: c.oy - (this.VH / 2 - 12) / c.z,
      w: (this.VW - 24) / c.z, h: (this.VH - 82) / c.z,
    }
    return this.createSeedAnchor(node, {
      x: source.x + source.width, y: source.y + source.height / 2,
      width: Math.max(4, Math.min(Math.max(source.width, source.height, 210 / c.z), 350 / c.z)),
      beside: { source, viewport, gap: 38 / c.z },
    })
  }

  /** The saved card itself, so its editor opens under it and follows it. */
  seedNode(path: string) {
    const file = this.findLoaded(path), node = file?.parent
    if (!file || !node || this.suspended) return
    const slot = { ...frameBox(file), scale: file.s }
    return { ...this.createSeedAnchor(node, { x: slot.x, y: slot.y, width: slot.width }, true),
      preview: () => slot,
      screen: () => {
        const card = this.findLoaded(path)
        return card && !this.suspended ? this.visibleRect(card, this.screenRect(card)) : null
      },
    }
  }

  private createSeedAnchor(node: Node, point: SeedPoint, saved = false) {
    const prior = node.layoutSnapshot.document ? undefined : new Map(node.children?.map(n => [n, geometry(n)]))
    const siblings = node.children?.map(frameBox) ?? []
    return { ...point, prior,
      preview: (kind: 'image' | 'video' | 'audio', aspectRatio: string) =>
        seedPlacement(point, { kind, aspectRatio }, siblings),
      reveal: (slot: ReturnType<typeof seedPlacement>, panelHeight: number) => {
        if (!this.attached(node) || this.suspended) return
        const c = this.camInFrame(this.cam, node)
        const rect = { x: slot.x, y: slot.y, w: slot.width, h: slot.height }
        const screen = {
          x: (rect.x - c.ox) * c.z + this.VW / 2, y: (rect.y - c.oy) * c.z + this.VH / 2,
          w: rect.w * c.z, h: rect.h * c.z,
        }
        // Preserve manual right-click placement when it already fits above or below the editor.
        // A saved card always makes room below, so its editor does not cover the references around it.
        if (!point.beside && screen.x >= 10 && screen.x + screen.w < this.VW - 10 &&
          screen.y >= 10 && screen.y + screen.h < this.VH - 70 &&
          ((!saved && screen.y >= panelHeight + 24) || screen.y + screen.h <= this.VH - panelHeight - 84)) return
        const hidden = screen.y + screen.h - (this.VH - panelHeight - 84)
        if (saved && hidden > 0 && screen.y - hidden >= 10 && screen.x >= 10 && screen.x + screen.w < this.VW - 10) {
          this.flyTo(node, { ox: c.ox, oy: c.oy + hidden / c.z, z: c.z })
          return
        }
        const frames = [rect]
        if (point.beside) {
          const { source } = point.beside
          frames.push({ x: source.x, y: source.y, w: source.width, h: source.height })
        }
        const minZoom = node === this.root ? Math.min(this.VW / node.width,this.VH / node.height) * .5 : 0
        const destination = draftCamera(selectionBounds(frames),rect,this.VW,this.VH,panelHeight,c.z,minZoom)
        if(destination) this.flyTo(node,destination)
      },
      screen: (slot?: ReturnType<typeof seedPlacement>) => {
        if (!this.attached(node) || this.suspended) return null
        const c = this.camInFrame(this.cam, node)
        return {
          x: ((slot?.x ?? point.x) - c.ox) * c.z + this.VW / 2,
          y: ((slot?.y ?? point.y) - c.oy) * c.z + this.VH / 2,
          w: (slot?.width ?? 0) * c.z, h: (slot?.height ?? 0) * c.z,
        }
      },
    }
  }

  dropDirectory(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect()
    const node = this.hitDir(clientX - rect.left, clientY - rect.top)?.node
    return (node?.virtual ? node.realDir : node)?.entry ?? this.root?.entry ?? null
  }

  private directoryView(node: Node): DirectoryView {
    if (!node.entry || node.virtual || !node.children || node.state !== 'loaded') throw Error('请等待目录加载完成')
    if (node.layoutSnapshot.error) throw Error(node.layoutSnapshot.error)
    return { path: node.entry.path, snapshot: node.layoutSnapshot, view: this.layoutEditor.document(node) }
  }

  async arrangeSelection(action: SelectionAction, toolbarHeight = 42) {
    const nodes = [...this.multiple]
    const parent = nodes[0]?.parent
    if (!parent || nodes.some(n => n.parent !== parent)) {
      this.cb.onNotice('请在同一层级选择要排版的项目')
      return
    }
    const boxes = nodes.map(n => {
      const box = frameBox(n)
      return this.visibleRect(n, { x: box.x, y: box.y, w: box.width, h: box.height })
    })
    const previous = this.camInFrame(this.cam, parent)
    const vertical = action === 'vertical' || action === 'left'
    const gap = nodes.some(n => n.kind === 'dir')
      ? folderGutter(this.fitZ(parent))[vertical ? 'y' : 'x']
      : (vertical ? 32 : 16) / previous.z
    const offsets = selectionOffsets(boxes, action, gap)
    if (!offsets.some(o => Math.hypot(o.x, o.y) > 1e-6)) return
    const x = Math.min(...boxes.map((r, i) => r.x + offsets[i].x))
    const y = Math.min(...boxes.map((r, i) => r.y + offsets[i].y))
    const w = Math.max(...boxes.map((r, i) => r.x + offsets[i].x + r.w)) - x
    const h = Math.max(...boxes.map((r, i) => r.y + offsets[i].y + r.h)) - y
    const area = selectionFocusArea(this.VW, this.VH, toolbarHeight)
    const current = { x: (x - previous.ox) * previous.z + this.VW / 2, y: (y - previous.oy) * previous.z + this.VH / 2,
      w: w * previous.z, h: h * previous.z }
    const adjust = !withinFocusArea(current, area)
    const restore = () => { if (this.attached(parent)) this.flyTo(parent, previous) }
    const before = this.layoutEditor.lastUndoAt
    await this.layoutEditor.shiftSelection(nodes, offsets, adjust ? restore : undefined)
    if (adjust && this.attached(parent) && this.layoutEditor.lastUndoAt > before && nodes.every(n => this.multiple.has(n))) {
      this.flyTo(parent, focusCamera({ x, y, w, h }, area, this.VW, this.VH, Math.max(current.w, current.h)))
    }
  }

  groupPlacement() {
    const parent = this.multiple.values().next().value?.parent
    if (!parent || parent.virtual || [...this.multiple].some(n => n.parent !== parent)) return
    const zoom = this.camInFrame(this.cam, parent).z
    return { dir: this.directoryView(parent), margin: {
      side: Math.max(PAD, 14 / zoom), top: Math.max(HEAD, (FOLDER_HEADER_HEIGHT + 12) / zoom), bottom: Math.max(PAD, 29 / zoom)
    } }
  }

  async folderViews(path: string) {
    const folder = await this.walkTo(path)
    if (!folder || typeof folder === 'string' || !folder.parent || folder.parent.virtual || folder.ignored || !await this.load(folder))
      throw Error('请先展开要解散的文件夹')
    return { parent: this.directoryView(folder.parent), child: this.directoryView(folder) }
  }

  private folderExit(node: Node, start: { x: number; y: number }, peers = [node]) {
    const parent = node.parent, target = parent?.parent
    if (!this.workbench || (peers.length === 1 && node.kind !== 'dir') || !parent?.entry || !target?.entry ||
        peers.some(n => !n.entry || n.parent !== parent) ||
        parent.bucketCount || target.bucketCount || parent.layoutSnapshot.document?.grouping ||
        target.layoutSnapshot.document?.grouping || !target.children) return
    const cam = this.camInFrame(this.cam, target)
    const left = this.VW / 2 - cam.ox * cam.z, top = this.VH / 2 - cam.oy * cam.z
    return new FolderExit(target.entry, target === this.root, this.screenRect(parent), selectionBounds(peers.map(n => this.screenRect(n))),
      start, this.VW, this.VH, () => (target.children ?? []).map(child => {
        const box = frameBox(child)
        return { x: left + box.x * cam.z, y: top + box.y * cam.z,
          width: box.width * cam.z, height: box.height * cam.z, scale: 1 }
      }))
  }

  folderExitFor(entry: Entry) {
    const folder = this.findLoaded(entry.path)
    if (folder?.entry?.id === entry.id) return this.folderExit(folder, { x: 0, y: 0 })
  }

  async movePlacement(file: Entry, dest: Entry, point?: { x: number; y: number }, entries = [file]): Promise<Change[]> {
    const node = this.findLoaded(file.path), target = this.findLoaded(dest.path)
    if (!node?.parent || !target || node.parent.virtual || target.ignored) return []
    const parent = node.parent
    if (!await this.load(target) || !this.attached(node) || !this.attached(target) || target.entry?.id !== dest.id)
      throw Error('目录已变化，请重试')
    const source = this.directoryView(parent), destination = this.directoryView(target)
    if (source.view.grouping || destination.view.grouping) return []
    const local = this.camInFrame(this.cam, target)
    const factor = this.camInFrame(this.cam, parent).z / local.z
    const center = point ? {
      x: local.ox + (point.x - this.VW / 2) / local.z,
      y: local.oy + (point.y - this.VH / 2) / local.z,
    } : { x: target.originX + target.width / 2, y: target.originY + target.height / 2 }
    placeTransfer(source, destination, entries, target, factor, center, !!point && parent.parent === target)
    const views = [source, destination]
    if (parent.parent?.entry && !parent.parent.bucketCount && !CanvasEngine.contains(parent, target)) {
      const frame = trimmedFrame(parent, (parent.children ?? []).filter(c => Object.hasOwn(source.view.items, c.name)))
      if (frame) {
        const owner = parent.parent === target ? destination : this.directoryView(parent.parent)
        const slot = owner.view.items[parent.name]
        if (slot && !owner.view.grouping) {
          Object.assign(slot, frame)
          if (owner !== destination) views.push(owner)
        }
      }
    }
    return views.map(d => ({ path: d.path, before: d.snapshot.document, after: d.view }))
  }

  /** Until no drag or save is under way, so that places are final. */
  private async calm() {
    for (let n = 0; n < 100 && (this.layoutEditor.interacting || this.drag); n++) await new Promise(done => setTimeout(done, 80))
    if (this.layoutEditor.interacting || this.drag) throw Error('用户正在拖动画布上的内容，请稍后再试')
  }

  /** One folder with the place of everything in it. The view stays where it is. */
  async folderPlaces(path: string, measure = false): Promise<CanvasFolder> {
    await this.calm()
    // An agent asks right after changing files, before the watcher has told this window.
    const loaded = this.findLoaded(path)?.state === 'loaded'
    const node = await this.walkTo(path, () => true)
    if (!node || typeof node === 'string') throw Error(node || '画布还没有准备好')
    if (node.kind !== 'dir' || !(await this.load(node))) throw Error('无法读取「' + node.name + '」')
    if (loaded) await this.refresh([path])
    if (node.layoutSnapshot.error) throw Error(node.layoutSnapshot.error)
    const pictures = (node.children ?? []).filter(c => c.kind === 'file' && isPicture(c.fileType) && !this.mediaDimensions(c)).slice(0, 400)
    if (pictures.length) {
      const sizes = await Promise.race([this.thumbs.prepare(pictures.map(c => c.entry!)), new Promise<null>(done => setTimeout(done, measure ? 6000 : 1500, null))])
      sizes?.forEach((size, i) => { if (size) pictures[i].mediaSize = { revision: entryRevision(pictures[i].entry!), ...size } })
    }
    await this.calm()
    if (!this.attached(node) || !node.children || !node.entry) throw Error('目录已变化，请重试')
    return {
      path, revision: node.layoutSnapshot.revision, view: this.layoutEditor.document(node), root: node === this.root,
      frame: { x: node.originX, y: node.originY, w: node.width, h: node.height },
      items: node.children.flatMap(child => {
        if (!child.entry) return []
        const { name, kind, fileType, childCount, mtime, seed } = child.entry
        return [{ name, kind, type: fileType, count: childCount, mtime, state: seed?.state, ...this.seenRect(child) }]
      }),
    }
  }

  /** Draws a folder, or the view of another canvas, once everything in it has loaded. */
  async draw(target: { path: string } | { view: { x: number; y: number; zoom: number }; frame: { width: number; height: number } }, limit = 9000): Promise<CanvasPicture> {
    if (!this.root || !(await this.load(this.root))) throw Error('无法读取项目目录')
    if ('view' in target) this.applyCamera(target.view, target.frame)
    else {
      const node = await this.walkTo(target.path)
      if (!node || typeof node === 'string') throw Error(node || '画布还没有准备好')
      if (node.kind !== 'dir' || !(await this.load(node))) throw Error('无法读取「' + node.name + '」')
      this.fly = null
      this.framingProject = false
      this.cam = { anchor: node, ...this.fitView(node) }
    }
    const waiting = () => this.frames.pending || this.thumbs.pending || this.texts.pending || this.folderTextures.needsFrame ||
      [...this.observedDirs].some(dir => dir.state === 'loading')
    await new Promise<void>(done => {
      const end = () => { clearTimeout(timer); off(); done() }
      // Every arrival paints again, so checking after a paint is enough.
      const off = this.subscribePaint(() => queueMicrotask(() => { if (!waiting()) end() }))
      const timer = setTimeout(end, limit)
      this.frames.request()
    })
    const { VW: width, VH: height } = this
    const sheet = document.createElement('canvas')
    sheet.width = width; sheet.height = height
    sheet.getContext('2d')!.drawImage(this.canvas, 0, 0, width, height)
    const shown = [...this.drawnDirs, ...this.drawnFiles].flatMap(hit => {
      const x = Math.max(0, hit.sx), y = Math.max(0, hit.sy), w = Math.min(width, hit.sx + hit.sw) - x, h = Math.min(height, hit.sy + hit.sh) - y
      return hit.node.entry && hit.node !== this.root && Math.min(w, h) >= 10 ? [{ path: hit.node.entry.path, x, y, w, h }] : []
    })
    return { data: sheet.toDataURL('image/jpeg', .86).split(',')[1], width, height, shown }
  }

  /** Where the cursor of an agent points when it works on these items: a point on the screen, even outside the visible part. */
  cursorPoint(paths: string[], actor?: string): { x: number; y: number; width: number; height: number; key: string } | null {
    const root = this.root?.entry?.path
    if (!root || !this.VW || !this.VH) return null
    const held = actor && this.agentMotion.size ? this.agentMotion.held(actor, now()) : undefined
    if (held?.node.parent && this.attached(held.node.parent)) {
      const c = this.camInFrame(this.cam, held.node.parent), r = held.rect, at = held.corner ? 1 : .6
      return { x: (r.x + r.w * at - c.ox) * c.z + this.VW / 2, y: (r.y + r.h * at - c.oy) * c.z + this.VH / 2, width: this.VW, height: this.VH, key: held.key }
    }
    const boxes: MediaRect[] = []
    for (const path of paths.slice(0, 40)) {
      // Inside a folder that has not been opened, the folder is what can be pointed at.
      for (let at = path; under(root, at) && at !== root; at = at.replace(/[/\\][^/\\]+$/, '')) {
        const id = noteIdOf(at.replace(/^.*[/\\]/, ''))
        const note = id && this.findLoaded(at.replace(/[/\\][^/\\]+$/, ''))?.notes?.find(n => n.id === id)
        if (note) {
          const c = this.camInFrame(this.cam, note.parent)
          boxes.push({ x: (note.pos.x - c.ox) * c.z + this.VW / 2, y: (note.pos.y - c.oy) * c.z + this.VH / 2, w: note.width * c.z, h: (note.section ? headOf(note.note.size) : note.height) * c.z })
          break
        }
        const node = this.findLoaded(at)
        if (node) { boxes.push(this.visibleRect(node, this.screenRect(node))); break }
      }
    }
    if (!boxes.length && !paths.includes(root)) return null
    if (!boxes.length) return { x: this.VW / 2, y: this.VH * .4, width: this.VW, height: this.VH, key: '' }
    const box = selectionBounds(boxes)
    // A folder that is larger than the screen is pointed at where it can be seen.
    const x0 = Math.max(box.x, 0), y0 = Math.max(box.y, 0), x1 = Math.min(box.x + box.w, this.VW), y1 = Math.min(box.y + box.h, this.VH)
    const seen = x1 > x0 && y1 > y0
    return { x: seen ? x0 + (x1 - x0) * .62 : box.x + box.w / 2, y: seen ? y0 + (y1 - y0) * .6 : box.y + box.h / 2, width: this.VW, height: this.VH, key: '' }
  }

  /** Shows what an agent changed, without moving the view. */
  async afterAgent(paths: string[]) {
    const root = this.root
    // Outer folders first: an inner one may be gone, and is then no longer read.
    const folders = [...new Set(paths.map(p => p.replace(/[/\\][^/\\]+$/, '')))].sort((a, b) => a.length - b.length)
    for (const folder of folders) await this.refresh([folder])
    const carried = this.agentMotion.size > 0
    const wait = carried ? Math.min(4000, this.agentMotion.end() - now()) : 0
    if (wait > 0) await new Promise(done => setTimeout(done, wait))
    if (root !== this.root || this.disposed) return
    const nodes = paths.slice(0, 60).flatMap(p => this.findLoaded(p) ?? [])
    // Carrying already showed what changed.
    if (!carried && nodes.length <= 24) for (const node of nodes) node.flashAt = now()
    this.frames.request()
  }

  /** While the user looks at the whole project, it stays whole and as large as possible. Any move of their own ends that. */
  reframe() {
    const { root } = this
    if (!root || !this.framingProject || this.fly || this.drag || this.layoutEditor.interacting || this.suspended || this.agentMotion.size) return
    const fit = this.fitView(root), view = this.camInFrame(this.cam, root)
    if (Math.abs(view.z / fit.z - 1) < .01 && Math.hypot(view.ox - fit.ox, view.oy - fit.oy) * fit.z < 8) return
    this.flyTo(root, fit)
    this.framingProject = true
  }

  /** Brings several items of one folder into view together. */
  async present(paths: string[]): Promise<string | null> {
    if (paths.length === 1) return this.reveal(paths[0])
    const nodes: Node[] = []
    for (const path of paths.slice(0, 60)) { const node = await this.walkTo(path, () => true); if (node && typeof node !== 'string') nodes.push(node) }
    const parent = nodes[0]?.parent
    if (!parent) return '画布里没有这些内容'
    const together = nodes.filter(n => n.parent === parent)
    const box = selectionBounds(together.map(n => this.seenRect(n)))
    this.navigateTo(parent, focusCamera(box, focusArea(this.VW, this.VH - this.bottomInset, 22), this.VW, this.VH, Math.max(this.VW, this.VH)), true)
    this.selectMany(new Set(together))
    return null
  }

  returnToCamera(view: CanvasScene['camera']) {
    if (!this.root) return
    const fit = Math.min(this.VW / this.root.width, this.VH / this.root.height)
    if (fit > 0) this.flyTo(this.root, { ox: view.x, oy: view.y, z: view.zoom * fit })
  }

  /** Grouping should keep the user's current zoom whenever the result fits. */
  async afterGroup(parent: string, path: string) {
    await this.refresh([parent])
    const folder = await this.walkTo(path)
    if (!folder || typeof folder === 'string') return
    this.select(folder)
    const r = this.screenRect(folder)
    if (r.x >= 0 && r.y >= 0 && r.x + r.w <= this.VW && r.y + r.h <= this.VH - this.bottomInset) return
    this.focusNode(folder, Math.min(620, this.VW * .82, (this.VH - this.bottomInset) * .86))
  }

  /** 新建完成：刷新目录，把新文件夹带到眼前并高亮 */
  async afterCreate(parentDir: string, newPath: string, point?: ReturnType<CanvasEngine['seedAnchor']>, quiet = false) {
    await this.refresh([parentDir])
    const n = await this.walkTo(newPath)
    if (!n || typeof n === 'string') return
    if (point && n.entry?.seed && n.parent?.entry?.path === parentDir && this.layoutEditor.active) {
      await this.layoutEditor.placeSeed(n, point)
      if (!this.attached(n)) return
    }
    // Put away while the user is already looking at something else: keep their selection and view.
    if (quiet) return
    if (!n.entry?.seed) n.flashAt = now()
    this.select(n)
    if (this.directoryAnchor) return
    if (point && n.parent && n.entry?.seed) {
      // Keep the directory and its breadcrumb in view even when a new row expands the frame.
      const fit = this.fitView(n.parent)
      if (Math.max(frameBox(n).width, frameBox(n).height) * fit.z >= 175) {
        const area = focusArea(this.VW, this.VH - this.bottomInset)
        if (this.currentDir()?.path !== parentDir || !withinFocusArea(this.screenRect(n), area)) this.flyTo(n.parent, fit)
        return
      }
    }
    this.focusNode(n, n.entry?.seed ? 290 : 150)
  }

  /** 重命名完成：刷新所在目录并高亮 */
  async afterRename(parentDir: string, newPath: string) {
    await this.refresh([parentDir])
    const n = this.findLoaded(newPath)
    if (n) { n.flashAt = now(); if (this.directoryAnchor || n.kind === 'file') this.select(n) }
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
    this.framingProject = this.workbench && !this.externalCamera
  }
  fitCurrent() {
    if (!this.root) return
    const dir = this.currentPath().at(-1)!
    if (dir === this.root) this.overview()
    else this.flyTo(dir)
  }
  zoomBy(factor: number) {
    if (!this.root || !Number.isFinite(factor) || factor <= 0) return
    const pending = this.fly
    const reversing = pending?.zoomStep && (pending.to.z - pending.from.z) * (factor - 1) < 0
    const target = pending && !reversing ? { anchor: pending.node, ...pending.to } : this.cam
    this.flyTo(target.anchor, { ox: target.ox, oy: target.oy, z: target.z * factor }, this.workbench)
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
    const k = this.suspended ? 1 : Math.min(1, (now() - fly.t0) / fly.dur)
    const e = fly.zoomStep ? 1 - (1 - k) ** 3 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
    const cam = this.cam
    if (this.directoryAnchor) {
      const folder = fly.node.kind === 'dir' ? fly.node : fly.node.parent
      this.directoryAnchor = (folder?.virtual ? folder.realDir : folder) ?? this.root
    }
    cam.anchor = fly.node
    cam.ox = fly.from.ox + (fly.to.ox - fly.from.ox) * e
    cam.oy = fly.from.oy + (fly.to.oy - fly.from.oy) * e
    cam.z = Math.exp(Math.log(fly.from.z) + (Math.log(fly.to.z) - Math.log(fly.from.z)) * e)
    this.ensureLoaded(fly.node)
    if (k >= 1) {
      Object.assign(cam, fly.to)
      this.fly = null
      if (fly.spotlight?.[0] === this.selected) {
        for (const node of fly.spotlight) if (this.attached(node)) node.flashAt = now()
      }
      if (this.pendingFocus === fly.node) { this.focus = fly.node; this.pendingFocus = null; this.cb.onFocus(fly.node.entry) }
    }
    this.normalize(fly.zoomStep ? { x: this.VW / 2, y: this.VH / 2, factor: cam.z / fly.from.z } : undefined)
    this.cameraInput()
    if (k >= 1) this.publishNavigation()
  }

  // ---------- 选中与预览 ----------
  private selectMany(nodes: Set<Node>) {
    if (this.selectedNote) this.selectNote(null)
    this.frames.request()
    this.multiFrame = undefined
    if (nodes.size < 2) { this.select(nodes.values().next().value ?? null); return }
    this.selected = null
    this.multiple = nodes
    this.cb.onSelect(null)
    this.selectedEntries = [...nodes].map(n => n.entry!)
    this.cb.onMultiSelect?.(this.selectedEntries)
  }
  private select(node: Node | null) {
    if (this.selectedNote) this.selectNote(null)
    this.frames.request()
    this.multiFrame = undefined
    if (this.multiple.size) { this.multiple.clear(); this.selectedEntries = []; this.cb.onMultiSelect?.([]) }
    this.selected = node
    if (this.workbench && node?.kind === 'dir' && this.layoutEditor.active) this.ensureLoaded(node)
    this.cb.onSelect(node?.entry ? (node.kind === 'dir' && node.state === 'loaded' ? { ...node.entry, childCount: node.childCount } : node.entry) : null)
  }
  /** 打开预览：列表是同一目录（或同一分组）下的所有文件 */
  openPreview(node: Node | null = this.selected) {
    if (!node) return
    if (node.kind === 'dir') { node.opened = true; this.ensureLoaded(node); this.navigateTo(node); return }
    if (!node.parent?.children) return
    if (this.workbench && node.entry?.seed && this.cb.onSeedOpen) {
      this.cb.onSeedOpen(node.entry)
      return
    }
    if (!this.workbench && isTextual(node.fileType)) { this.focusText(node); return }
    const files = node.parent.children.filter(c => c.kind === 'file')
    this.cb.onOpen(files.map(f => f.entry!), files.indexOf(node))
  }
  /** Select without navigation. A lazily loaded branch may not be ready yet. */
  selectLoadedPath(path: string) {
    const node = this.findLoaded(path)
    if (!node) return false
    this.select(node)
    return true
  }
  /** 预览切换或主动查看详情时，只更新选中，不移动视野。 */
  selectEntry(entry: Entry) {
    if (!this.selectLoadedPath(entry.path) && this.directoryAnchor) {
      // A paged folder can contain entries whose canvas region is still unloaded.
      this.select(null)
      this.cb.onSelect(entry)
    }
  }

  private hitTop(x: number, y: number) {
    return this.drawnStack.findLast(d => x >= d.sx && x <= d.sx + d.sw && y >= d.sy && y <= d.sy + d.sh) ?? null
  }
  private hitAction(x: number, y: number) {
    const top = this.hitTop(x, y)
    if (top?.play && overPlay(top.play, { x, y })) return { node: top.node, action: 'play' as const }
    if (top?.stack) return { node: top.node, action: 'stack' as const, stack: top.stack }
    // Compute from the current pointer, so a quick click also works before the hover frame.
    if (!top || top.node.kind !== 'dir' || top.node.virtual || top.node.ignored || (this.workbench && !top.node.parent)) return null
    const action = top.header?.actions.find(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h)
    return action ? { ...action, node: top.node } : null
  }
  private hitFile(x: number, y: number): Hit | null {
    const top = this.hitTop(x, y)
    if (!top) return null
    if (top.node.kind === 'file') return this.drawnFiles.findLast(d => d.node === top.node) ?? top
    if (!this.workbench || top.header || top.stack || top.node.ignored) return null
    if (top.node.expanded) {
      let nearest: Hit | null = null, best = Infinity
      for (const hit of this.drawnFiles) {
        if (hit.node.parent !== top.node || Math.min(hit.sw, hit.sh) >= 24 || Math.max(hit.sw, hit.sh) < FILE_HIT_PX) continue
        const distance = fileHitDistance({ x: hit.sx, y: hit.sy, w: hit.sw, h: hit.sh }, x, y)
        if (Number.isFinite(distance) && distance <= best) { nearest = hit; best = distance }
      }
      return nearest
    }
    const hit = overviewItemAt(top.node, { x: top.sx, y: top.sy, w: top.sw, h: top.sh }, x, y,
      (node, rect) => this.visibleRect(node, rect))
    if (!hit || hit.node.kind !== 'file' || Math.max(hit.rect.w, hit.rect.h) < FILE_HIT_PX) return null
    const { rect } = hit
    return { node: hit.node, sx: rect.x, sy: rect.y, sw: rect.w, sh: rect.h }
  }
  private hitDir(x: number, y: number) {
    const top = this.hitTop(x, y)
    return top ? this.drawnDirs.findLast(d => CanvasEngine.contains(d.node, top.node)) ?? null : null
  }

  private marqueeSelection(box: Marquee<Node>, end: { x: number; y: number }) {
    const hits: Hit[] = []
    if (box.dragged(end) && this.attached(box.scope)) {
      // Project only the starting level, including children normally rendered as one texture.
      const { ox, oy, z } = this.camInFrame(this.cam, box.scope)
      for (const node of box.scope.children ?? []) {
        if (!node.entry) continue
        const x = (node.pos.x + node.originX * node.s - ox) * z + this.VW / 2
        const y = (node.pos.y + node.originY * node.s - oy) * z + this.VH / 2
        const r = this.visibleRect(node, { x, y, w: node.width * node.s * z, h: node.height * node.s * z })
        if (r.x > this.VW || r.y > this.VH || r.x + r.w < 0 || r.y + r.h < 0) continue
        hits.push({ node, sx: r.x, sy: r.y, sw: r.w, sh: r.h })
      }
    }
    const previous = this.selected ? [this.selected] : this.multiple
    return { hits, selected: box.collect(end, hits, previous, node => node.parent === box.scope) }
  }

  private agentSelection(press: Node) {
    if (this.multiple.size > 1 && this.multiple.has(press))
      return this.selectedEntries
  }

  private drawMultiFrame() {
    this.multiFrame = undefined
    const gesture = this.layoutEditor.gesture
    if (!this.workbench || !this.layoutEditor.active || this.multiple.size < 2 || this.marquee ||
        gesture?.exit?.preview || gesture?.drop?.progress === 1) return
    const members = [...this.multiple], member = members[0]
    if (members.some(n => n.parent !== member.parent)) return
    const box = selectionBounds(members.map(n => this.visibleRect(n, this.screenRect(n))))
    const { ctx } = this
    const pad = selectionPadding
    const frame = { member, x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }
    this.multiFrame = frame
    ctx.save()
    ctx.globalAlpha = 1
    const lifting = this.layoutEditor.gesture?.moved && !this.layoutEditor.gesture.exit?.preview
    if (lifting) {
      ctx.fillStyle = this.colors.focus + '09'
      this.roundRect(frame.x, frame.y, frame.w, frame.h, 10); ctx.fill()
    }
    ctx.strokeStyle = lifting ? this.colors.focus + 'ca' : this.colors.focus + '80'
    ctx.lineWidth = lifting ? 1.5 : 1
    ctx.setLineDash([4, 4])
    this.roundRect(frame.x, frame.y, frame.w, frame.h, 10)
    ctx.stroke()
    ctx.restore()
  }

  // Whitespace between selected siblings is a grip. Never cover other files or controls.
  private selectionGrip(x: number, y: number) {
    const frame = this.multiFrame
    if (!frame || !this.layoutEditor.active || x < frame.x || y < frame.y ||
        x > frame.x + frame.w || y > frame.y + frame.h) return null
    const top = this.hitTop(x, y)
    return top && top.node === frame.member.parent && !top.header && !top.stack ? frame.member : null
  }

  // ---------- 交互 ----------
  private panBy(dx: number, dy: number) {
    this.cam.ox += dx / this.cam.z
    this.cam.oy += dy / this.cam.z
    this.reanchor()
    this.cameraInput()
  }

  private zoomAt(mx: number, my: number, f: number, shiftX = 0, shiftY = 0) {
    const cam = this.cam, VW = this.VW, VH = this.VH
    // Map the previous contact midpoint to the new one in a single transform.
    const px = cam.ox + (mx - shiftX - VW / 2) / cam.z
    const py = cam.oy + (my - shiftY - VH / 2) / cam.z
    const factor = Math.max(.125, Math.min(8, f))
    cam.z *= factor
    cam.ox = px - (mx - VW / 2) / cam.z
    cam.oy = py - (my - VH / 2) / cam.z
    this.normalize({ x: mx, y: my, factor })
    this.cameraInput()
  }

  private stepMotion(t: number) {
    if (this.suspended || this.fly || this.drag || this.layoutEditor.interacting || this.motionReduced) {
      this.motion.cancel()
      return
    }
    const motion = this.motion.step(t)
    if (motion?.kind === 'pan') this.panBy(motion.dx, motion.dy)
    if (motion?.kind === 'zoom') this.zoomAt(motion.x, motion.y, Math.exp(motion.logScale))
  }

  /** All overlays pass viewport coordinates through the same canvas origin. */
  wheelFromClient(e: WheelEvent) {
    const rect = this.canvas.getBoundingClientRect()
    this.wheel(e, e.clientX - rect.left, e.clientY - rect.top)
  }

  wheel(e: WheelEvent, x: number, y: number) {
    if (!this.root || this.layoutEditor.interacting || this.marquee) return
    const time = now()
    const input = this.wheelGesture.read(e, this.wheelMode, time, this.VW, this.VH)
    if (!input) return
    this.frames.request()
    this.hoverPreview = undefined
    this.fly = null
    // Keep the rest of a scroll gesture inside the document at its boundary.
    if (!e.ctrlKey && !e.metaKey && Math.abs(input.dy) >= Math.abs(input.dx)) {
      const h = this.hitFile(x, y)
      if (h && isTextual(h.node.fileType) && h.sw >= CODE_PX && h.node.textVisible) {
        const n = h.node
        const lineH = (h.sw / CODE_FS) * 1.45
        const doc = this.texts.get(n.entry!)
        const total = doc instanceof TextDoc ? doc.lines.length : 0
        const max = Math.max(0, total - n.textVisible + 2)
        const before = n.scroll
        n.scroll = Math.min(max, Math.max(0, n.scroll + input.dy / lineH))
        if (n.scroll !== before || (this.wheelLatch?.node === n && time < this.wheelLatch.until)) {
          this.motion.cancel()
          this.wheelLatch = { node: n, until: time + WHEEL_LATCH_MS }
          return
        }
      }
    }
    this.wheelLatch = null
    if (input.kind === 'pan') {
      this.motion.cancel()
      this.panBy(input.dx, input.dy)
    } else if (input.direct || !this.workbench || this.motionReduced || this.drag) {
      this.motion.cancel()
      this.zoomAt(x, y, Math.exp(input.logScale * this.zoomSpeed))
    } else {
      this.zoomAt(x, y, Math.exp(this.motion.wheel(x, y, input.logScale * this.zoomSpeed, time)))
    }
  }

  private bindInput() {
    const canvas = this.canvas
    const pointers = new Map<number, { x: number; y: number; startX: number; startY: number }>()
    // pan：按在空白处（或按着空格）平移；press：按在文件或文件夹把手上，还没决定是点击还是拖
    let pan = false, press: Node | null = null, lastPinch = 0, moved = 0
    let gripPress = false
    let notePress: NoteNode | null = null, lastNote: { node: NoteNode; t: number } | null = null
    /** The second click on the same words is for writing. */
    const tapNote = (node: NoteNode) => {
      const twice = lastNote?.node === node && now() - lastNote.t < DBL_MS
      lastNote = twice ? null : { node, t: now() }
      this.selectNote(node, twice)
    }
    let actionPress: { node: Node; action: FolderAction | 'stack' | 'play'; stack?: OverviewStack<Node> } | null = null
    let lpTimer = 0                                            // 长按拿起文件夹
    let lastClick: { t: number; x: number; y: number; target: Node | null } | null = null
    const clearHold = () => { clearTimeout(lpTimer); lpTimer = 0; this.hold = null }
    const rel = (e: { clientX: number; clientY: number }) => {
      const r = canvas.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      const listener = (event: Event) => {
        if (t === canvas || type === 'blur') this.frames.request()
        fn(event as HTMLElementEventMap[K])
      }
      t.addEventListener(type, listener, opts)
      this.disposers.push(() => t.removeEventListener(type, listener, opts))
    }
    const setCursor = () => {
      canvas.classList.toggle('dragging', pan && pointers.size > 0)
      canvas.classList.toggle('space', (this.spaceHeld || this.handTool))
      const gesture = this.layoutEditor.gesture
      canvas.classList.toggle('moving', !!this.drag || !!gesture?.moved)
      canvas.classList.toggle('layout-moving', !!gesture?.moved)
      const edge = !(this.spaceHeld || this.handTool) && this.layoutEditor.active
        ? gesture ? gesture.resize : this.mouse && this.resizeHandleAt(this.mouse.x, this.mouse.y)?.edge : null
      const axis = edge && resizeCursor(edge)
      for (const direction of ['width', 'height', 'both', 'reverse']) canvas.classList.toggle(`resizing-${direction}`, axis === direction)
      const action = !(this.spaceHeld || this.handTool) && this.mouse ? this.hitAction(this.mouse.x, this.mouse.y) : null
      const hover = !action && !axis && !gesture && !this.drag && !this.spaceHeld && !this.handTool && this.mouse
      const word = hover ? this.noteAt(hover.x, hover.y) : null
      if (word !== this.hoverNote) { this.hoverNote = word; this.frames.request() }
      const file = hover && !word ? this.hitFile(hover.x, hover.y) : null
      const grip = !!word || hover && !file && this.selectionGrip(hover.x, hover.y)
      canvas.classList.toggle('selection-move', !!grip)
      const folder = hover && !file && !grip ? this.hitDirHandle(hover.x, hover.y) : null
      canvas.classList.toggle('folder-grab', !this.workbench && !!folder?.parent)
      canvas.classList.toggle('folder-move', this.workbench && !!folder?.parent)
      canvas.classList.toggle('header-action', !!action && !this.layoutEditor.interacting && !this.drag && !axis)
      canvas.title = axis ? this.selectedNote ? '' : '拖动调整文件夹边界，内容保持原位'
        : word ? word.section ? '拖动整个分区，双击修改标题' : '拖动文字，双击修改'
        : grip ? '拖动整个选区'
        : action?.action === 'play' ? '播放 ' + action.node.name
        : action?.action === 'stack' ? ''
        : action?.action === 'arrange' ? '按当前宽度整理，只改变坐标；可撤销' : action ? '文件夹快捷菜单'
        : this.workbench && this.layoutEditor.active && folder?.entry && folder.parent?.parent
          ? '拖出父框可移到上一级，拖动中按住 Shift 仅调整位置'
        : folder?.parent ? (folder.virtual ? '拖动月份分组，只改变画布位置；双击查看内容' : '拖动标题栏或边框，移动整个文件夹；空格拖动平移画布')
        : file && !this.previewable(file) ? nodeTitle(file.node.name) : ''
    }

    // A finger has no second button, and iOS sends no contextmenu, so holding still opens the menu.
    let holding: ReturnType<typeof setTimeout> | undefined, held = -Infinity
    const release = () => { clearTimeout(holding); holding = undefined }
    on(canvas, 'pointerdown', e => {
      release()
      if (!this.root || e.button !== 0 || this.layoutEditor.busy) return
      // The edge of a phone belongs to the system's way back.
      if (e.pointerType === 'touch' && e.clientX < this.edge) return
      this.folderMotion.clear()
      this.motion.cancel()
      this.wheelGesture.reset()
      this.wheelLatch = null
      if (this.pickReference && !this.spaceHeld && !this.handTool) {
        const { x, y } = rel(e), file = this.hitFile(x, y)?.node.entry
        if (file) {
          e.preventDefault()
          lastClick = null
          this.pickReference(file)
          return
        }
      }
      if (this.beginReferenceDrag && !pointers.size && !this.spaceHeld && !this.handTool && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        const { x, y } = rel(e), file = this.hitFile(x, y)?.node.entry
        if (file && this.beginReferenceDrag(file, e)) {
          lastClick = null
          return
        }
      }
      if (this.focus) this.unfocus()
      // Leaving the field saves what was typed.
      if (this.typing) { (document.activeElement as HTMLElement | null)?.blur(); if (this.layoutEditor.busy) return }
      try { canvas.setPointerCapture(e.pointerId) } catch { /* 指针已失效 */ }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY })
      if (pointers.size === 1) {
        moved = 0; this.fly = null; gripPress = false
        const { x, y } = rel(e)
        const resize = !(this.spaceHeld || this.handTool) && this.layoutEditor.active ? this.resizeHandleAt(x, y) : null
        const additive = e.shiftKey || e.metaKey || e.ctrlKey
        const words = resize ? isNote(resize.node) ? resize.node : null : this.spaceHeld || this.handTool || additive || this.pickReference ? null : this.noteAt(x, y)
        // A finger moves the canvas until something is selected.
        if (words && (e.pointerType !== 'touch' || words === this.selectedNote)) {
          if (words !== this.selectedNote) this.selectNote(words)
          this.cam = this.camInFrame(this.cam, words.parent)
          press = null; pan = false; lastClick = null; actionPress = null
          this.mouse = { x, y }
          if (this.layoutEditor.begin(words as unknown as Node, resize?.edge ?? false, x, y, this.cam.z)) notePress = words
          setCursor()
          return
        }
        const f = this.spaceHeld || this.handTool || resize ? null : this.hitFile(x, y)
        const grip = !f && !resize && !additive && !this.spaceHeld && !this.handTool && this.selectionGrip(x, y)
        // Selecting never writes a layout or starts a file move.
        if (!resize && !grip && this.workbench && !this.spaceHeld && !this.handTool && e.pointerType !== 'touch' && !this.pickReference) {
          const hit = f?.node ?? this.hitDirHandle(x, y)
          if ((additive && hit?.entry) || (!hit && !this.hitAction(x, y))) {
            const scope = hit?.parent ?? this.hitDir(x, y)?.node ?? this.root
            this.marquee = new Marquee({ x, y }, scope, hit ?? null, additive)
            this.mouse = { x, y }; press = null; pan = false
            return
          }
        }
        actionPress = !(this.spaceHeld || this.handTool) && !resize ? this.hitAction(x, y) : null
        if (actionPress) {
          if (actionPress.action !== 'stack') this.select(actionPress.node)
          press = null; pan = false; lastClick = null
          this.mouse = { x, y }; setCursor(); return
        }
        const d = this.spaceHeld || this.handTool || f || resize ? null : this.hitDirHandle(x, y)
        if (resize) { press = resize.node as Node; pan = false }
        else if (grip) { press = grip; gripPress = true; pan = false }
        // One finger moves the canvas, also over pictures. Only what is already selected moves instead.
        else if (e.pointerType === 'touch' && this.workbench && (f?.node ?? d) && (f?.node ?? d) !== this.selected) { press = null; pan = true; this.motion.beginPan(now()) }
        else if (f && Math.max(f.sw, f.sh) >= (this.workbench ? FILE_HIT_PX : DRAG_MIN_PX)) { press = f.node; pan = false }
        else if (d) { press = d; pan = false }
        else {
          press = null; pan = true
          if (this.workbench && (this.handTool || this.spaceHeld || e.pointerType === 'touch'))
            this.motion.beginPan(now())
          // 按在文件夹框内空白处：马上移动是平移，按住不动一会儿就拿起这个文件夹
          const body = (this.spaceHeld || this.handTool) ? null : this.hitDirBody(x, y)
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
        if (press && this.layoutEditor.active && !(this.workbench && e.altKey && !resize && press.entry)) {
          const parent = press.parent
          const together = !resize && this.multiple.has(press) && [...this.multiple].every(n => n.parent === parent)
          const peers = together ? paintOrder([...this.multiple]) : []
          if (!together) this.select(press)
          this.cam = this.camInFrame(this.cam, press.parent ?? press)
          const z = this.cam.z
          if (!this.layoutEditor.begin(press, resize?.edge ?? false, x, y, z, peers)) { press = null; pan = true }
        }
        this.mouse = { x, y }
        if (e.pointerType === 'touch' && this.workbench) {
          const { clientX, clientY } = e
          holding = setTimeout(() => {
            holding = undefined
            if (pointers.size !== 1 || moved >= DRAG_START_PX || this.drag) return
            this.layoutEditor.cancel(); this.motion.cancel(); clearHold()
            press = null; pan = false; lastClick = null; moved = DRAG_START_PX; held = now(); pointers.clear()
            openMenu(clientX, clientY)
          }, 500)
        }
      }
      if (pointers.size === 2) {
        release()
        this.cb.onAgentDrag?.(null)
        this.marquee = undefined
        lastClick = null
        moved = DRAG_START_PX
        // 第二根手指：放弃拖动，转成捏合
        clearHold(); this.cancelDrag(); this.layoutEditor.cancel(); press = null; notePress = null; actionPress = null; pan = false
        const [a, b] = [...pointers.values()]; lastPinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
      setCursor()
    })
    on(canvas, 'pointermove', e => {
      this.mouse = rel(e)
      if (holding && pointers.get(e.pointerId) && Math.hypot(e.clientX - pointers.get(e.pointerId)!.startX, e.clientY - pointers.get(e.pointerId)!.startY) > DRAG_START_PX) release()
      if (this.marquee) return
      setCursor()
      const p = pointers.get(e.pointerId); if (!p) return
      const dx = e.clientX - p.x, dy = e.clientY - p.y
      p.x = e.clientX; p.y = e.clientY
      // A shaky tap may cross many pixels in total without ever leaving the click target.
      if (actionPress || press || notePress) moved = Math.max(moved, Math.hypot(e.clientX - p.startX, e.clientY - p.startY))
      if (actionPress) return
      if (notePress) { this.layoutEditor.move(this.mouse.x, this.mouse.y, e.shiftKey); setCursor(); return }
      if (pointers.size === 1 && press) {
        if (moved > DRAG_START_PX && press.entry && !this.layoutEditor.gesture?.resize &&
            this.cb.onAgentDrag?.(press.entry, e, this.agentSelection(press))) {
          this.layoutEditor.gesture?.drop?.clear()
          this.layoutEditor.gesture?.alignment?.clear()
          this.mouse = null
          return
        }
        if (this.layoutEditor.gesture) { this.layoutEditor.move(this.mouse.x, this.mouse.y, e.shiftKey); setCursor(); return }
        if (!this.drag && moved > DRAG_START_PX) { this.startDrag(press); setCursor() }
        if (this.drag) { this.drag.clientX = e.clientX; this.drag.clientY = e.clientY }
      } else if (pointers.size === 1 && pan) {
        // A fingertip never lands quite still. Until it has really left, it is a tap.
        if (e.pointerType === 'touch') {
          const far = Math.hypot(e.clientX - p.startX, e.clientY - p.startY)
          if (moved < DRAG_START_PX && far < 10) return
          moved = Math.max(moved, DRAG_START_PX, far)
        } else moved += Math.abs(dx) + Math.abs(dy)
        if (moved >= DRAG_START_PX) clearHold()
        if (this.spaceHeld) this.spaceUsed = true
        this.motion.drag(-dx, -dy, now())
        this.panBy(-dx, -dy)
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        const m = rel({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 })
        this.zoomAt(m.x, m.y, lastPinch > 1 && d > 1 ? d / lastPinch : 1, dx / 2, dy / 2)
        lastPinch = d
      }
    })
    const endPointer = (e: PointerEvent) => {
      const pointer = pointers.get(e.pointerId)
      if (!pointer) return
      pointers.delete(e.pointerId)
      release()
      if (press || actionPress) moved = Math.max(moved, Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY))
      lastPinch = 0
      clearHold()
      if (pointers.size > 0) {
        pan = pointers.size === 1
        lastClick = null
        moved = DRAG_START_PX
        setCursor()
        return
      }
      if (notePress) {
        const node = notePress, resized = !!this.layoutEditor.gesture?.resize, { x, y } = rel(e)
        notePress = null
        if (e.type === 'pointerup' && moved >= DRAG_START_PX) this.layoutEditor.move(x, y, e.shiftKey)
        const dragged = this.layoutEditor.gesture?.moved
        void this.layoutEditor.end(e.type !== 'pointerup')
        if (e.type === 'pointerup' && !dragged && !resized) tapNote(node)
        setCursor()
        return
      }
      if (pan && moved >= DRAG_START_PX && e.type === 'pointerup' && !this.motionReduced)
        this.motion.release(now())
      else this.motion.cancel()
      if (this.marquee) {
        const box = this.marquee
        this.marquee = undefined
        if (e.type === 'pointerup') {
          const end = rel(e)
          const blankClick = !box.additive && !box.dragged(end)
          if (blankClick && lastClick && !lastClick.target && now() - lastClick.t < DBL_MS &&
              Math.hypot(end.x - lastClick.x, end.y - lastClick.y) < DBL_PX) {
            lastClick = null
            this.doubleClick(end.x, end.y, { x: e.clientX, y: e.clientY })
          } else {
            lastClick = blankClick ? { t: now(), ...end, target: null } : null
            this.selectMany(this.marqueeSelection(box, end).selected)
            this.cb.onTap?.(null, { x: e.clientX, y: e.clientY })
          }
        }
        setCursor()
        return
      }
      if (actionPress) {
        const pressed = actionPress, { x, y } = rel(e), hit = this.hitAction(x, y)
        actionPress = null; lastClick = null; press = null; pan = false; setCursor()
        if (e.type === 'pointerup' && moved < DRAG_START_PX && hit?.node === pressed.node && hit.action === pressed.action) {
          if (hit.action === 'stack') {
            if (pressed.stack === hit.stack) this.openStack(hit.node, hit.stack)
          } else if (hit.action === 'play') this.openPreview(hit.node)
          else if (hit.action === 'arrange') void this.arrangeFolder(hit.node.entry!.path)
          else this.cb.onContextMenu({ x: e.clientX, y: e.clientY, target: hit.node.entry!, dir: hit.node.entry!, isRoot: hit.node === this.root })
        }
        return
      }
      // Dropping onto chat is a reference only. Roll back the provisional
      // layout (and any edge pan) before the editor can persist or move files.
      if (press?.entry && moved > DRAG_START_PX && !this.layoutEditor.gesture?.resize &&
          e.type === 'pointerup' && this.cb.onAgentDrag?.(press.entry, e, this.agentSelection(press))) {
        this.layoutEditor.cancel()
        this.cancelDragAndReturn()
        lastClick = null; press = null; pan = false; setCursor()
        return
      }
      this.cb.onAgentDrag?.(null)
      const resizing = this.layoutEditor.gesture?.resize
      if (this.layoutEditor.gesture && e.type === 'pointerup') {
        const { x, y } = rel(e)
        const gesture = this.layoutEditor.gesture
        const armed = !!gesture.exit?.preview && !gesture.drop?.target && !this.dropFolderAt(x, y)
        if ((gesture.exit || gesture.drop?.target) && (x < 0 || y < 0 || x > this.VW || y > this.VH)) {
          this.layoutEditor.cancel()
          lastClick = null; pan = false; press = null; setCursor()
          return
        }
        const hover = !e.shiftKey && gesture.drop?.target ? this.dropFolderAt(x, y)?.node : undefined
        if (hover?.entry && gesture.drop?.ready(hover) && gesture.node.entry) {
          this.layoutEditor.cancel(true)
          this.layoutHome = null
          lastClick = null; pan = false; press = null; setCursor()
          this.sendMove(gesture.node.entry, hover.entry, gesture.peers, { x, y })
          return
        }
        this.layoutEditor.move(x, y, e.shiftKey)
        const exit = gesture.exit
        if (armed && exit?.preview && gesture.node.entry) {
          const rect = exit.preview
          // Roll back transient layout changes before computing both on-disk layouts.
          this.layoutEditor.cancel(true)
          this.layoutHome = null
          lastClick = null; pan = false; press = null; setCursor()
          this.sendMove(gesture.node.entry, exit.target, gesture.peers, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 })
          return
        }
      }
      const layoutMoved = this.layoutEditor.gesture?.moved
      if (this.layoutEditor.gesture) void this.layoutEditor.end(e.type !== 'pointerup')
      if (layoutMoved || resizing || (gripPress && !this.drag)) { lastClick = null; pan = false; press = null; setCursor(); return }
      if (this.drag) {
        if (e.type === 'pointerup') {
          this.drag.clientX = e.clientX; this.drag.clientY = e.clientY
          this.mouse = rel(e)
          this.stepDrag()
          this.drop()
        } else this.cancelDrag()
        lastClick = null
      } else if (!this.handTool && !this.spaceHeld && moved < DRAG_START_PX && e.type === 'pointerup') {
        const { x, y } = rel(e), t = now()
        const words = e.pointerType === 'touch' && !press && this.noteAt(x, y)
        if (words) { tapNote(words); pan = false; lastClick = null; setCursor(); return }
        const file = press ? null : this.hitFile(x, y)
        const target = press ?? (file ? Math.max(file.sw, file.sh) >= FILE_HIT_PX ? file.node : null : this.hitDirHandle(x, y))
        if (lastClick && lastClick.target === target && t - lastClick.t < DBL_MS && Math.hypot(x - lastClick.x, y - lastClick.y) < DBL_PX) {
          // 双击：两次都是没移动的点击才算。不用浏览器的 dblclick，它在拖动后也会触发
          lastClick = null
          this.doubleClick(x, y, { x: e.clientX, y: e.clientY })
        } else {
          lastClick = { t, x, y, target }
          this.select(target)
          this.cb.onTap?.(target?.entry ?? null, { x: e.clientX, y: e.clientY })
        }
      } else lastClick = null
      pan = false; press = null
      setCursor()
    }
    on(canvas, 'pointerup', endPointer)
    on(canvas, 'pointercancel', endPointer)
    on(canvas, 'pointerleave', () => { if (!this.drag) this.mouse = null; setCursor() })

    on(canvas, 'wheel', e => {
      if (!this.root) return
      e.preventDefault()
      if (this.layoutEditor.interacting) return
      this.wheelFromClient(e)
    }, { passive: false })


    on(canvas, 'contextmenu', e => {
      // Android sends this as well after a held finger already opened the menu.
      if (now() - held < 1000) return e.preventDefault()
      release()
      if (!this.root || this.drag || this.layoutEditor.interacting) { this.motion.cancel(); return }
      e.preventDefault()
      openMenu(e.clientX, e.clientY)
    })
    const openMenu = (clientX: number, clientY: number) => {
      this.motion.cancel()
      if (!this.root || this.drag || this.layoutEditor.interacting) return
      const { x, y } = rel({ clientX, clientY })
      const words = this.noteAt(x, y)
      if (words) { this.selectNote(words); return }
      const f = this.hitFile(x, y)
      let target: Node | null, dir: Node
      if (f && Math.max(f.sw, f.sh) >= FILE_HIT_PX) { target = f.node; dir = f.node.realDir! }
      else {
        const d = this.hitDir(x, y)
        // Whitespace belongs to a directory for paste/create, but isn't the
        // directory card itself. Only headers, borders and collapsed cards select.
        const handle = this.selectionGrip(x, y) ?? this.hitDirHandle(x, y, true)
        const n = handle ?? d?.node ?? this.root
        target = handle && !handle.virtual ? handle : null
        dir = n.virtual ? n.realDir! : n
      }
      const selection = target && this.multiple.has(target) ? [...this.multiple].map(n => n.entry!) : undefined
      if (!selection) this.select(target)
      this.cb.onContextMenu({ x: clientX, y: clientY, target: target?.entry ?? null, dir: dir.entry!, isRoot: target === this.root, selection })
    }


    on(window, 'keydown', e => {
      if (e.key === 'Shift') this.layoutEditor.bypassAlignment(true)
      if (!this.keyboardEnabled || !this.root) return
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]')) return
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as HTMLElement)?.closest?.('button')) return
      this.frames.request()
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
        this.motion.cancel()
        this.cb.onAgentDrag?.(null)
        actionPress = null
        if (this.marquee) { this.marquee = undefined; pointers.clear(); setCursor() }
        else if (this.layoutEditor.gesture) { this.layoutEditor.cancel(); press = null; notePress = null; pan = false; setCursor() }
        else if (this.selectedNote) this.selectNote(null)
        else if (this.drag) { this.cancelDragAndReturn(); press = null; setCursor() }
        else if (this.focus) this.closeReader()
        else if (this.selected || this.multiple.size) this.select(null); else this.up()
      } else if (e.key === ' ' && this.drag) {
        // 拖动中按空格：立刻飞进指针下的文件夹，不用等
        e.preventDefault()
        if (!e.repeat) this.springNow()
      } else if (e.key === ' ') {
        // 空格：按住拖动是平移；单按一下（没拖）松开时预览
        e.preventDefault()
        if (!e.repeat) { this.spaceHeld = true; this.spaceUsed = false; setCursor() }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedNote) { e.preventDefault(); void this.removeNote() }
      else if (e.key === 'Enter' && this.selectedNote) { e.preventDefault(); this.editNote() }
      else if (e.key === 'Enter') { if (this.selected) { e.preventDefault(); this.openPreview() } }
    })
    on(window, 'keyup', e => {
      if (this.spaceHeld || this.layoutEditor.gesture) this.frames.request()
      if (e.key === 'Shift') this.layoutEditor.bypassAlignment(false)
      if (e.key !== ' ' || !this.spaceHeld) return
      this.spaceHeld = false; setCursor()
      if (!this.spaceUsed && this.keyboardEnabled && this.selected) this.openPreview()
    })
    on(window, 'blur', () => { this.motion.cancel(); this.wheelGesture.reset(); this.cb.onAgentDrag?.(null); this.marquee = undefined; this.spaceHeld = false; clearHold(); release(); this.cancelDrag(); this.layoutEditor.cancel(); pointers.clear(); press = null; notePress = null; actionPress = null; pan = false; setCursor() })
  }

  private hitLabel(x: number, y: number) {
    return this.drawnLabels.find(l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h) ?? null
  }

  /** 双击文件预览，双击文件夹飞进去，双击空白处添加节点 */
  private doubleClick(x: number, y: number, point: { x: number; y: number }) {
    if (!this.root) return
    const f = this.hitFile(x, y)
    if (f && Math.max(f.sw, f.sh) >= FILE_HIT_PX) {
      const label = this.hitLabel(x, y)
      if (label?.node === f.node) f.node.scroll = Math.max(0, label.line - 3)
      this.select(f.node); this.openPreview(f.node); return
    }
    const d = this.hitDir(x, y)
    if (this.workbench && this.cb.onAdd && (!d || (d.node.expanded && !d.node.ignored)) && !this.selectionGrip(x, y) && !this.hitDirHandle(x, y, true)) {
      // Titles, borders and folded cards still open their folder.
      const node = d?.node ?? this.root
      const dir = (node.virtual ? node.realDir : node)?.entry
      if (dir) { this.cb.onAdd(dir, point); return }
    }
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

  async arrangeFolder(path: string) {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.kind !== 'dir' || n.virtual || this.layoutEditor.interacting) return
    if (!(await this.load(n)) || root !== this.root || !this.attached(n) || this.layoutEditor.interacting) return
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「自由摆放」即可整理布局。'); return }
    this.cam = this.camInFrame(this.cam, n.parent ?? n)
    if (n.notes) return this.arrangeWithNotes(n, true)
    // Reserve a readable toolbar at the current zoom without resizing any child.
    const scale = this.screenRect(n).w / n.width
    const gap = n.children?.some(child => child.kind === 'dir') ? folderGutter(scale).y : Math.max(GAP, 26 / scale)
    await this.layoutEditor.arrange(n, Math.max(HEAD, (FOLDER_HEADER_HEIGHT + 12) / scale), gap)
  }

  /** Titled areas stay together, with their title above them. */
  private async arrangeWithNotes(dir: Node, keep: boolean) {
    try {
      const folder = await this.folderPlaces(dir.entry!.path, !keep)
      if (!this.attached(dir) || folder.view.grouping) return
      await this.layoutEditor.apply(dir, arrangeInAreas(folder, blocksOf(folder, []), undefined, keep), (dir, layout) => noteNodes(dir, layout.notes, now()))
    } catch (error) { this.cb.onNotice(error instanceof Error ? error.message : '整理失败，请重试') }
  }

  async galleryFolder(path: string) {
    const root = this.root, n = root?.entry?.path === path ? root : this.findLoaded(path)
    if (!n || n.virtual || n.kind !== 'dir' || this.galleryPreparing || this.layoutEditor.interacting) return
    if (!(await this.load(n)) || root !== this.root || !this.attached(n) || this.layoutEditor.interacting) return
    if (!this.layoutEditor.active) { this.cb.onNotice('切换到「自由摆放」即可排列图片墙。'); return }
    if (n.notes?.some(note => note.section)) return this.arrangeWithNotes(n, false)
    const files = n.children!.filter(c => c.kind === 'file')
    if (!files.length) { this.cb.onNotice('进入含有图片或视频的目录后，可以排列图片墙。'); return }
    const revision = n.layoutSnapshot.revision, children = n.children
    this.galleryPreparing = true
    try {
      const media = files.filter(c => isPicture(c.fileType))
      const previews = await this.thumbs.prepare(media.map(c => c.entry!))
      if (root !== this.root || this.disposed || !this.attached(n)) return
      if (this.layoutEditor.interacting || !this.layoutEditor.active || n.children !== children || n.layoutSnapshot.revision !== revision) {
        this.cb.onNotice('目录或布局已变化，请重新排列图片墙。'); return
      }
      const ratios = new Map(media.map((c, i) => [c, previews[i] ? previews[i]!.width / previews[i]!.height : c.seedRatio ?? 4 / 3]))
      this.cam = this.camInFrame(this.cam, n.parent ?? n)
      const scale = this.screenRect(n).w / n.width
      const top = Math.max(HEAD, (FOLDER_HEADER_HEIGHT + 18) / scale,
        ...n.children!.filter(c => c.kind === 'dir').map(c => { const box = frameBox(c); return box.y + box.height + 28 - n.originY }))
      const aspects = files.map(c => ratios.get(c) ?? c.seedRatio ?? 4 / 3)
      const height = Math.max(H0, n.height)
      const sheet = files.length >= 5 && files.every(f => f.seedRatio || ratios.has(f))
        ? planAssetRows(aspects, { width: n.width, top, bottom: height, justify: true }) : null
      const layout = planPortraitRows(aspects, n.width, top, height) ?? sheet ?? planGallery(aspects, n.width, top, height)
      await this.layoutEditor.gallery(n, files, layout)
    } finally { this.galleryPreparing = false }
  }

  private resizeHandles(): { edge: ResizeEdge; x: number; y: number; node: Node | NoteNode }[] {
    const note = this.selectedNote
    if (note) {
      const view = this.typing ? null : this.noteView()
      return view ? frameHandles(view).filter(h => note.section || h.edge === 'e' || h.edge === 'w' ? true : false).concat(note.section || view.h >= 80 || view.w < 40 ? [] : [{ edge: 'e', x: view.x + view.w, y: view.y + view.h / 2 }]).map(h => ({ ...h, node: note })) : []
    }
    const n = this.selected
    if (n && this.workbench && n.kind === 'file' && n.parent && ['image', 'video'].includes(n.entry?.fileType ?? '') && this.multiple.size < 2)
      return frameHandles(this.visibleRect(n, this.screenRect(n))).filter(handle => handle.edge.length === 2).map(handle => ({ ...handle, node: n }))
    if (!n || (this.workbench && !n.parent) || n.kind !== 'dir' || n.state !== 'loaded') return []
    return frameHandles(this.screenRect(n)).map(handle => ({ ...handle, node: n }))
  }

  private resizeHandleAt(x: number, y: number, handles = this.resizeHandles()) {
    // Leave the rest of the border available for moving the group by its frame.
    const handle = handles.find(h => Math.abs(x - h.x) <= 10 && Math.abs(y - h.y) <= 10)
    if (!handle) return null
    if (isNote(handle.node)) return handle
    const top = this.hitTop(x, y)
    if (top?.header && top.node !== handle.node && CanvasEngine.contains(handle.node, top.node)) return null
    const action = this.hitAction(x, y)?.action
    return action === 'menu' || action === 'arrange' ? null : handle
  }

  private drawLayoutHandles() {
    if (!this.layoutEditor.active || this.layoutEditor.gesture?.drop?.progress === 1 || this.layoutEditor.gesture?.exit?.preview) return
    const handles = this.resizeHandles()
    if (!handles.length) return
    const { ctx, mouse } = this
    const g = this.layoutEditor.gesture
    const active = g?.resize || (!g && mouse && !this.handTool && !this.spaceHeld
      ? this.resizeHandleAt(mouse.x, mouse.y, handles)?.edge : null)
    const ink = this.workbench ? this.colors.focus : '#b9d1c6'
    ctx.save(); ctx.globalAlpha = 1
    ctx.lineWidth = 1.3
    for (const h of handles) {
      const cursor = resizeCursor(h.edge)
      const w = cursor === 'height' ? 14 : cursor === 'width' ? 5 : 7
      const height = cursor === 'width' ? 14 : cursor === 'height' ? 5 : 7
      const hot = active === h.edge
      ctx.fillStyle = hot ? ink : this.workbench ? this.colors.paper : '#19332e'
      ctx.strokeStyle = hot ? this.colors.onFocus : ink
      this.roundRect(h.x - w / 2, h.y - height / 2, w, height, 2.5); ctx.fill(); ctx.stroke()
    }
    if (g?.resize && g.moved && mouse) {
      const slot = geometry(g.node), size = g.node.kind === 'file' ? this.visibleRect(g.node, { x: 0, y: 0, w: slot.width, h: slot.height }) : { w: slot.width, h: slot.height }
      const label = Math.round(size.w) + ' × ' + Math.round(size.h) + (g.limited ? '  ·  已达边界' : '')
      ctx.font = '500 11px ' + FONT
      const w = Math.ceil(ctx.measureText(label).width) + 18
      const x = Math.max(6, Math.min(this.VW - w - 6, mouse.x + 14))
      const y = Math.max(6, mouse.y + 40 > this.VH ? this.VH - 56 : mouse.y + 13)
      ctx.fillStyle = '#23313ce8'
      this.roundRect(x, y, w, 24, 7); ctx.fill()
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(label, x + w / 2, y + 12)
    }
    ctx.restore()
  }

  // ---------- 拖文件 ----------
  private startDrag(node: Node) {
    if (!this.multiple.has(node)) this.select(node)
    const nodes = this.multiple.has(node) ? new Set(this.multiple) : new Set([node])
    const mixed = [...nodes].some(n => !n.entry || n.realDir !== node.realDir)
    this.drag = { node, nodes, mixed, target: null, reason: '', via: '', home: { ...this.cam }, hover: null, hoverSince: 0, hoverX: 0, hoverY: 0, edgeSince: Infinity, crumbEl: null, clientX: 0, clientY: 0 }
  }

  /**
   * 文件夹的「把手」：收起状态下整个框都能按住拖；展开后拖标题栏或边框，框内空白处用于框选或平移。
   * 根目录不能拖；自动分组只在自由摆放中调整视图位置。
   */
  private hitDirHandle(x: number, y: number, includeRoot = false): Node | null {
    const top = this.hitTop(x, y)
    // A compact parent is painted as one texture. Its visible subfolders
    // still own the exposed area of their tiles, without opening them.
    if (this.workbench && top && !top.header && !top.stack && top.node.kind === 'dir' && !top.node.expanded) {
      const hit = overviewItemAt(top.node, { x: top.sx, y: top.sy, w: top.sw, h: top.sh }, x, y,
        (node, rect) => this.visibleRect(node, rect))
      if (hit?.node.kind === 'dir' && hit.node.entry && Math.min(hit.rect.w, hit.rect.h) >= 16)
        return hit.node
    }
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
    if (!best || best.sw < (this.workbench ? 22 : DRAG_MIN_PX)) return null
    const n = best.node
    if ((this.workbench && !n.parent) || (!n.parent && !this.layoutEditor.active && !includeRoot) || (n.virtual && !this.layoutEditor.active)) return null
    if (this.workbench) {
      const small = Math.min(best.sw, best.sh) < 56
      return top?.header || small || (!n.expanded && !n.children?.length) ? n : null
    }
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

  private sendMove(file: Entry, dest: Entry, peers: Node[], point?: { x: number; y: number }) {
    if (peers.length <= 1) this.cb.onMove(file, dest, point)
    else this.cb.onMove(file, dest, point, peers.map(n => n.entry!))
  }

  private insideSelection(nodes: Set<Node>, target: Node | null) {
    for (let n = target; n; n = n.parent) if (nodes.has(n)) return true
    return false
  }

  private dropFolderAt(x: number, y: number) {
    const g = this.layoutEditor.gesture, drop = g?.drop
    if (!this.workbench || !drop || !g.node.entry || g.bypass || g.node.parent?.virtual ||
        x < 8 || y < 8 || x > this.VW - 8 || y > this.VH - 8 || Math.hypot(x - g.x, y - g.y) < 14) return
    const shelf = g.exit?.shelf
    if (shelf && x >= shelf.x && x <= shelf.x + shelf.w && y >= shelf.y && y <= shelf.y + shelf.h) return
    // Ignore dragged subtrees, then use paint order so a covered sibling can't steal the drop.
    const hit = this.drawnDirs.findLast(h => x >= h.sx && x <= h.sx + h.sw && y >= h.sy && y <= h.sy + h.sh &&
      !this.insideSelection(drop.moving, h.node) && !CanvasEngine.contains(h.node, g.node))
    if (!hit?.node.entry || hit.node.ignored || Math.min(hit.sw, hit.sh) < 28) return
    const inset = drop.ready(hit.node) ? 1 : 7
    if (x > hit.sx + inset && x < hit.sx + hit.sw - inset && y > hit.sy + inset && y < hit.sy + hit.sh - inset)
      return hit
  }

  private drawFolderDrop() {
    const g = this.layoutEditor.gesture, drop = g?.drop, m = this.mouse
    if (!this.workbench || !drop || !m) return false
    const h = this.dropFolderAt(m.x, m.y)
    drop.update(h?.node, m.x, m.y, now())
    if (!h) return false
    const ready = drop.ready(h.node)
    const { ctx } = this
    const [x, y, w, height] = this.clampRect(h.sx, h.sy, h.sw, h.sh)
    ctx.save()
    ctx.globalAlpha = 1
    ctx.strokeStyle = ready ? this.colors.focus : this.colors.focus + '95'
    ctx.fillStyle = ready ? this.colors.focus + '1a' : this.colors.focus + '0a'
    ctx.lineWidth = ready ? 1.75 : 1.25
    if (!ready) ctx.setLineDash([5, 4])
    this.roundRect(x, y, w, height, 13); ctx.fill(); ctx.stroke()
    // Don't open a folder or request any media just to draw a landing preview.
    if (ready && h.node.state === 'loaded' && !h.node.bucketCount && !h.node.layoutSnapshot.document?.grouping &&
        !g.node.parent?.layoutSnapshot.document?.grouping) {
      const { ox, oy, z } = this.camInFrame(this.cam, h.node)
      const left = this.VW / 2 - ox * z, top = this.VH / 2 - oy * z
      const center = { x: (m.x - left) / z, y: (m.y - top) / z }
      const tiles = drop.preview(h.node, center, z, () => g.peers.map(n => projectSlot(g.before.get(n)!, g.zoom / z)))
      paintLanding(ctx, tiles, left, top, z, this.colors)
    }
    ctx.restore()
    const count = g.peers.length > 1 ? g.peers.length + ' 项 · ' : ''
    paintDropHint(ctx, m, this.VW, this.VH, count + (ready ? '松开移入' : '停留移入') + '「' + h.node.name + '」',
      drop.progress, FONT, (text, width) => this.fitText(text, width), this.colors)
    return true
  }

  private springNow() {
    const d = this.drag
    if (!d?.hover || this.insideSelection(d.nodes, d.hover)) return
    this.flyTo(d.hover)
    d.hoverSince = Infinity
  }

  private cancelDrag() {
    if (!this.drag) return
    this.drag.crumbEl?.classList.remove('drop-hover')
    this.drag = null
    this.canvas.classList.toggle('moving', false)
  }

  private drop() {
    const d = this.drag
    this.cancelDrag()
    if (!d) return
    if (d.target?.entry && d.node.entry) this.sendMove(d.node.entry, d.target.entry, [...d.nodes], d.crumbEl ? undefined : this.mouse ?? undefined)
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
    const el = document.elementFromPoint?.(d.clientX, d.clientY) as HTMLElement | null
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
    let target: Node | null = hover ?? (this.workbench && m.x >= 0 && m.x <= this.VW && m.y >= 0 && m.y <= this.VH ? this.root : null)
    while (target?.virtual) target = target.parent
    if (target && d.nodes.has(target)) target = null
    const bucket = hover?.virtual ? hover : null             // 自动分组只是视图，要说清楚会放到哪
    d.reason = ''; d.via = ''
    if (d.mixed) {
      d.reason = '请移动同一目录下的项目'
    } else if (target && target === src) {
      d.reason = bucket
        ? `「${bucket.name}」是自动分组，不是真实文件夹；「${d.node.name}」已经在「${target.name}」里了`
        : `「${d.node.name}」已经在「${target.name}」里了`
    } else if (target && this.insideSelection(d.nodes, target)) {
      d.reason = `不能把「${d.node.name}」放进它自己里面`
    } else if (target && bucket) {
      d.via = `（「${bucket.name}」是自动分组）`
    }
    d.target = target && !d.reason ? target : null

    // 悬停自动飞入：只对收起的文件夹和面包屑，并且指针要基本停住。展开的文件夹能看到内容，直接放就行
    const springable = !!hover && !this.insideSelection(d.nodes, hover) && (!!crumbEl || !hover.expanded)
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
      this.cam.ox += vx * 16 / this.cam.z; this.cam.oy += vy * 16 / this.cam.z; this.reanchor()
    }
  }

  /** 落点的路径，只留最后三级：…/品牌宣传片/成片 */
  private pathLabel(n: Node) {
    const names = this.ancestors(n).filter(a => !a.virtual).map(a => a.name)
    return (names.length > 3 ? '…/' : '') + names.slice(-3).join('/')
  }

  private drawMoveHint(name: string, destination: string, ready: boolean) {
    const { ctx, mouse } = this
    if (!mouse) return
    ctx.save()
    ctx.globalAlpha = 1
    ctx.font = '500 12px ' + FONT
    const w = Math.max(1, Math.min(300, this.VW - 16,
      Math.max(ctx.measureText(name).width, ctx.measureText(destination).width) + 26))
    const x = Math.max(8, mouse.x + w + 24 > this.VW ? mouse.x - w - 14 : mouse.x + 14)
    const y = Math.max(8, mouse.y + 80 > this.VH ? mouse.y - 66 : mouse.y + 14)
    ctx.shadowColor = '#203e5220'; ctx.shadowOffsetY = 3; ctx.shadowBlur = 12
    ctx.fillStyle = '#fffffffa'
    this.roundRect(x, y, w, 52, 11); ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = ready ? '#99c9bf' : '#d9e0e7'
    ctx.lineWidth = 1; ctx.stroke()
    ctx.fillStyle = '#253446'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    ctx.fillText(this.fitText(name, w - 24), x + 12, y + 16)
    ctx.fillStyle = ready ? '#167664' : '#63748b'
    ctx.font = '11px ' + FONT
    ctx.fillText(this.fitText(destination, w - 24), x + 12, y + 35)
    ctx.restore()
  }

  /** 拖动中的覆盖层：目标框高亮、悬停计时、跟手的缩略图和提示 */
  private drawDrag() {
    const d = this.drag, m = this.mouse
    if (!d || !m) return
    const { ctx } = this
    ctx.save(); ctx.globalAlpha = 1
    const th = d.target && this.drawnDirs.find(h => h.node === d.target)
    if (th && (!this.workbench || th.node.parent)) {
      const [x, y, w, h] = this.clampRect(th.sx, th.sy, th.sw, th.sh)
      ctx.fillStyle = this.workbench ? this.colors.focus + '12' : 'rgba(232,163,60,.08)'
      this.roundRect(x, y, w, h, 10); ctx.fill()
      ctx.strokeStyle = this.workbench ? this.colors.focus : ACCENT; ctx.lineWidth = 2; ctx.stroke()
    }
    if (this.workbench) {
      const dest = d.target === this.root ? '项目根目录' : d.target && this.pathLabel(d.target)
      this.drawMoveHint(d.nodes.size > 1 ? '已选 ' + d.nodes.size + ' 项' : nodeTitle(d.node.name), dest ? '松开移至 ' + dest + d.via : d.reason || '拖到目标文件夹 · Esc 取消', !!dest)
    } else this.drawDragThumbnail(d, m)
    // 悬停计时圈：满了就飞进去
    if (d.hover && isFinite(d.hoverSince) && !this.fly) {
      const k = Math.min(1, (now() - d.hoverSince) / SPRING_MS)
      if (k > 0.15) {
        ctx.strokeStyle = this.workbench ? this.colors.focus : ACCENT; ctx.lineWidth = 3; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.arc(m.x, m.y, 14, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); ctx.stroke()
      }
    }
    ctx.restore()
  }

  private drawDragThumbnail(d: NonNullable<CanvasEngine['drag']>, m: { x: number; y: number }) {
    const { ctx } = this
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
      ctx.fillText(this.fitText(nodeTitle(d.node.name), gw - 44), gx + 8, gy + 7)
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
    ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5; this.roundRect(gx, gy, gw, gh, 8); ctx.stroke()
    // 提示条
    const label = d.target ? `移动到 ${this.pathLabel(d.target)}${d.via}` : d.reason || '拖到文件夹上 · Esc 取消并回到原处'
    ctx.font = `500 12px ${FONT}`
    const lw = Math.min(ctx.measureText(label).width + 20, 520), ly = gy + gh + 8
    ctx.fillStyle = d.target ? ACCENT : d.reason ? '#5a2e2e' : 'rgba(28,32,39,.95)'; this.roundRect(gx, ly, lw, 24, 12); ctx.fill()
    ctx.fillStyle = d.target ? '#1a1407' : d.reason ? '#f3c4c4' : '#b7bec9'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    ctx.fillText(this.fitText(label, lw - 20), gx + 10, ly + 12)
  }

  /** Move the viewport at its edges so a single layout drag can travel beyond the screen. */
  private stepLayoutDrag(elapsed: number) {
    const g = this.layoutEditor.gesture, mouse = this.mouse
    if (!g?.moved || !mouse || g.resize || g.drop?.target) { this.layoutEdgeSince = Infinity; return }
    const velocity = (value: number, low: number, high: number) => value < low + EDGE_PX
      ? -Math.min(1, (low + EDGE_PX - value) / EDGE_PX)
      : value > high - EDGE_PX ? Math.min(1, (value - high + EDGE_PX) / EDGE_PX) : 0
    const vx = velocity(mouse.x, 0, this.VW)
    const vy = g.exit && !g.bypass && mouse.y <= 50 ? 0 : velocity(mouse.y, 0, this.VH)
    if (!vx && !vy) { this.layoutEdgeSince = Infinity; return }
    if (!Number.isFinite(this.layoutEdgeSince)) this.layoutEdgeSince = now()
    if (now() - this.layoutEdgeSince < EDGE_DELAY_MS) return
    const dx = vx * Math.min(32, elapsed) * 0.65 / this.cam.z
    const dy = vy * Math.min(32, elapsed) * 0.65 / this.cam.z
    this.cam.ox += dx; this.cam.oy += dy
    this.layoutEditor.pan(dx, dy)
  }

  // Show a way back only on a settled, genuinely blank workspace. Work
  // from loaded top-level frames, without opening folders or moving the view.
  private contentDirection(camera: Cam, time: number) {
    if (!this.workbench || this.fly || this.drag || this.marquee || this.layoutEditor.interacting ||
        time - this.cameraChangedAt < 220 || this.canvas.classList.contains('dragging') ||
        !this.root?.children?.length || this.drawnStack.some(hit => hit.node !== this.root || hit.stack)) return
    let best = Infinity, angle: number | undefined
    for (const child of this.root.children) {
      const box = frameBox(child)
      const dx = Math.max(box.x, Math.min(camera.ox, box.x + box.width)) - camera.ox
      const dy = Math.max(box.y, Math.min(camera.oy, box.y + box.height)) - camera.oy
      const distance = dx * dx + dy * dy
      if (distance < best) {
        best = distance
        angle = Math.atan2(dy, dx)
      }
    }
    return angle
  }

  private releaseIdle() {
    if (this.disposed || this.frames.pending) return
    if (this.suspended) {
      this.hires.clear()
      this.thumbs.trim(true)
      this.folderTextures.clear()
    } else {
      this.hires.trim(now())
      this.thumbs.trim(false, 0)
    }
  }

  private publishPath() {
    const path = this.currentPath()
    const key = JSON.stringify(path.map(n => [n.id, n.name, n.entry?.path]))
    if (key !== this.lastCrumbKey) { this.lastCrumbKey = key; this.cb.onPath(path); this.publishNavigation() }
    return path
  }

  // ---------- 主循环 ----------
  private frame = () => {
    if (this.disposed) return
    if (this.suspended && this.directoryAnchor && this.root && !this.drag && !this.layoutEditor.interacting) {
      this.motion.cancel()
      this.stepFly()
      this.publishPath()
      this.thumbs.endFrame(true)
      return
    }
    if (this.suspended && this.lastCrumbKey && !this.fly && !this.drag && !this.layoutEditor.interacting) {
      this.motion.cancel()
      this.video.set(null)
      this.thumbs.endFrame(true)
      return
    }
    const t = now(), elapsed = t - this.lastT
    if (elapsed > 250) { this.fpsAcc = 0; this.fpsN = 0 }
    else { this.fpsAcc += elapsed; this.fpsN++ }
    this.lastT = t
    this.frameNo++
    this.thumbs.frame = this.frameNo
    this.texts.frame = this.frameNo
    // Changing either bitmap dimension clears all pixels. ResizeObserver runs
    // after rAF, so keep the previous frame intact until we can replace it.
    const { ctx, VW, VH, canvas, dpr } = this
    const width = Math.round(VW * dpr), height = Math.round(VH * dpr)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = this.workbench ? this.colors.background : '#11181d'; ctx.fillRect(0, 0, VW, VH)
    if (!this.root) return
    this.stepFly()
    this.stepMotion(t)
    this.stepLayoutDrag(elapsed)
    const last = this.lastView
    if (!last || last.anchor !== this.cam.anchor || last.ox !== this.cam.ox ||
        last.oy !== this.cam.oy || last.z !== this.cam.z) {
      this.thumbs.resetView()
      this.hires.resetView()
      this.texts.resetView()
      this.lastView = { ...this.cam }
    }
    this.overviewImages = 0
    this.folderTextures.beginFrame(this.motionReduced ? undefined : this.lastT)
    this.stackedFiles.clear(); this.stackCovers = 0; this.stackedOverview = false
    this.drawnCount = 0; this.drawnDirs = []; this.drawnFiles = []; this.drawnLabels = []; this.drawnStack = []; this.drawnNotes = []
    // 聚焦中的代码格子缩小到画不出代码了，就退出聚焦；飞行被打断则放弃等待聚焦
    if (this.focus && this.screenRect(this.focus).w < CODE_PX) this.unfocus()
    if (this.pendingFocus && !this.fly) this.pendingFocus = null

    // Project only the minimap into root coordinates. Round-tripping the
    // render camera through the root can lose whole files at deep zoom.
    let c = this.cam, paint = c
    while (c.anchor.parent) {
      c = this.toParent(c)
      if (c.z * Math.max(c.anchor.width, c.anchor.height) < 1e8 || paint.anchor.kind === 'file') paint = c
    }
    const zr = Math.min(Number.MAX_VALUE / 128, c.z / this.fitZ())
    // The zoom readout follows the rendered camera. Keep the heavier minimap
    // and stats on their existing sampling interval.
    const percent = Math.round(zr * 100)
    if (percent !== this.zoomPercent) {
      this.zoomPercent = percent
      for (const listener of this.zoomListeners) listener()
    }
    // A world-aligned dot field makes panning and zooming legible outside the groups.
    if (this.workbench && this.grid) paintDotGrid(ctx, VW, VH, VW / 2 - paint.ox * paint.z, VH / 2 - paint.oy * paint.z, paint.z, zr, this.colors, dpr)
    else {
      const spacing = 36 * Math.pow(2, Math.log2(c.z / this.fitZ()) % 1)
      const dx = ((VW / 2 - c.ox * c.z) % spacing + spacing) % spacing
      const dy = ((VH / 2 - c.oy * c.z) % spacing + spacing) % spacing
      ctx.fillStyle = '#29343b'
      for (let x = dx; x < VW; x += spacing) for (let y = dy; y < VH; y += spacing) ctx.fillRect(x, y, 1, 1)
    }
    this.drawNode(paint.anchor, paint.ox, paint.oy, paint.z, 1)
    ctx.globalAlpha = 1
    if (this.workbench) {
      if (this.selected) this.drawOverviewSelection(this.selected)
      for (const node of this.multiple) this.drawOverviewSelection(node)
    }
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
    this.drawMultiFrame()
    this.publishSelectionFrame()
    this.drawLayoutHandles()
    const gesture = this.layoutEditor.gesture
    const hovering = this.drawFolderDrop()
    if (!hovering && !gesture?.exit?.preview && gesture?.alignment?.guides.length && gesture.node.parent) {
      const { ox, oy, z } = this.camInFrame(this.cam, gesture.node.parent)
      paintGuides(ctx, gesture.alignment.guides, VW / 2 - ox * z, VH / 2 - oy * z, z, this.dpr)
    }
    if (!hovering && gesture?.exit && !gesture.bypass && this.mouse) {
      paintFolderExit(ctx, gesture.exit, FONT, (text, w) => this.fitText(text, w), gesture.peers.length, this.colors)
      if (gesture.exit.preview && this.mouse.y > 54) {
        const count = gesture.peers.length > 1 ? gesture.peers.length + ' 项 · ' : ''
        paintDropHint(ctx, this.mouse, VW, VH, count + '松开移至「' + gesture.exit.destination + '」',
          1, FONT, (text, width) => this.fitText(text, width), this.colors)
      }
    }
    this.stepDrag()
    this.drawDrag()
    if (this.marquee && this.mouse && this.marquee.dragged(this.mouse)) {
      const { hits, selected } = this.marqueeSelection(this.marquee, this.mouse)
      this.marquee.draw(ctx, this.mouse, hits, selected, { x: VW, y: VH }, this.colors)
    }

    // 悬停播放：鼠标下足够大的视频（平移、拖文件时不播）
    const still = !this.workbench || (!this.fly && t - this.cameraChangedAt >= 100)
    const hv = still && this.mouse && !this.marquee && !this.drag && !this.canvas.classList.contains('dragging') ? this.hitFile(this.mouse.x, this.mouse.y) : null
    if (this.workbench && !this.drag && !this.layoutEditor.interacting) {
      const highlighted = this.generationHover
      if (highlighted && this.attached(highlighted) && !this.stackedFiles.has(highlighted)) {
        const r = this.visibleRect(highlighted, this.screenRect(highlighted))
        this.drawFileHover({ node: highlighted, sx: r.x, sy: r.y, sw: r.w, sh: r.h })
      }
      if (hv && this.mouse && !this.resizeHandleAt(this.mouse.x, this.mouse.y)) this.drawFileHover(hv)
      if (this.draftReferences) {
        const { labels, target } = this.draftReferences
        const card = target?.()
        if (card) this.drawLinks(this.drawnFiles.filter(f => f.node.entry && labels.has(f.node.entry.path.replaceAll('\\', '/'))),
          { sx: card.x, sy: card.y, sw: card.w, sh: card.h }, t)
        for (const file of this.drawnFiles) {
          const path = file.node.entry?.path
          const label = path && labels.get(path.replaceAll('\\', '/'))
          if (!label) continue
          paintReferenceBadge(ctx, file, label)
        }
      }
      const entry = this.selected?.entry
      if (!this.draftReferences && !this.beginReferenceDrag && !this.pickReference &&
          (entry?.seed?.referencePaths || entry?.generationRefs) && this.root.entry) {
        const to = this.drawnFiles.findLast(f => f.node === this.selected)
        if (to && Math.max(to.sw, to.sh) >= 145 && Math.min(to.sw, to.sh) >= 72) {
          const root = this.referenceRoot(this.root.entry.path)
          const paths = entry.seed && new Set(entry.seed.referencePaths?.map(path => root.replaceAll('\\', '/').replace(/\/$/, '') + '/' + path))
          this.drawLinks(paths ? this.drawnFiles.filter(f => f.node.entry && paths.has(f.node.entry.path.replaceAll('\\', '/')))
            : this.generationLinks.find(entry, this.drawnFiles, root, this.source), to, t)
        }
      }
    }
    const overPlayer = hv?.play && this.mouse && overPlay(hv.play, this.mouse)
    this.drawHoverPreview(this.beginReferenceDrag || overPlayer ? null : hv, t)
    this.video.set(!this.suspended && !document.hidden && hv && hv.node.fileType === 'video' && Math.max(hv.sw, hv.sh) >= HOVER_PLAY_PX ? hv.node.entry : null)

    if (this.spotlight) this.drawSpotlight(this.spotlight.path, this.spotlight.strength)
    for (const listener of this.paintListeners) listener()
    this.thumbs.endFrame()
    if (this.fly || this.drag || this.hold || gesture?.moved || this.motion.active || (this.agentMotion.size && this.agentMotion.active(t)) ||
        this.video.needsAnimation || this.folderTextures.needsFrame) this.frames.request()
    this.frames.at(this.folderTextures.nextExpiry)
    // Wake after input settles for hover, finer previews and the return arrow.
    if (t < this.cameraChangedAt + 140) this.frames.at(this.cameraChangedAt + 140)
    else if (t < this.cameraChangedAt + 220 && this.drawnStack.length <= 1) this.frames.at(this.cameraChangedAt + 220)
    if (t - this.lastTrim > 2000 && !this.fly && t - this.cameraChangedAt > 1000) {
      this.lastTrim = t
      this.hires.trim(t)
      this.thumbs.trim()
    }
    if (this.frameNo % 30 === 0 || !this.frames.pending) this.evictIfNeeded()

    const path = this.publishPath()

    if (this.frameNo % 10 === 0 || t - this.lastStats >= 160) {
      this.lastStats = t
      this.publishNavigation()
      const fps = this.fpsAcc > 0 ? Math.round(1000 * this.fpsN / this.fpsAcc) : 0
      this.fpsAcc = 0; this.fpsN = 0
      const generation = this.visibleGeneration(path[path.length - 1], t)
      if (generation && generation.visibleUntil > t) this.frames.at(generation.visibleUntil)
      this.cb.onStats({
        generation,
        contentDirection: this.contentDirection(c, t),
        stackedOverview: this.stackedOverview,
        emptyProject: this.root.state === 'loaded' && !this.root.children?.length && !this.root.notes,
        fps, drawn: this.drawnCount, loaded: this.loadedDirs.size, unloaded: this.unloadCount,
        depth: path.length - 1, thumbs: this.thumbs.size,
        count: path[path.length - 1].childCount,
        zoom: zr < 1e4 ? zr.toFixed(zr < 10 ? 2 : 0) + '×' : '10^' + Math.log10(zr).toFixed(1),
        map: {
          x: this.root.originX, y: this.root.originY, width: this.root.width, height: this.root.height,
          nodes: this.stackedOverview ? [] : (this.workbench ? this.root.children ?? [] : this.root.children?.filter(n => n.kind === 'dir') ?? []).slice(0,250).map(n => ({ id: n.id, name: n.name, x: n.pos.x + n.originX * n.s, y: n.pos.y + n.originY * n.s, w: n.width * n.s, h: n.height * n.s, color: n.kind === 'dir' ? this.tint(n) : TYPE_COLOR[n.fileType] })),
          viewport: { x: c.ox - VW / (2 * c.z), y: c.oy - VH / (2 * c.z), w: VW / c.z, h: VH / c.z },
        },
      })
    } else if (!this.frames.pending) this.frames.at(this.lastStats + 160)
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
