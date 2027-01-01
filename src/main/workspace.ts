import { promises as fs, realpathSync } from 'node:fs'
import { bohu } from './agents/bohuAccount'
import { basename, join, relative, isAbsolute, resolve } from 'node:path'
import type { LayoutWrite } from '@core/directoryLayout'
import type { NewFileKind } from '@core/fileTemplates'
import type { ImageWrite, MoveResult } from '@core/types'
import type { CsvSchema } from '@core/csvTable'
import type { CanvasScene } from '@core/canvasScene'
import { taskFinished, type FileTaskProgress } from '@core/fileTask'
import { SearchIndex } from '@core/searchIndex'
import { AgentService } from './agents/service'
import { registerAgentIpc } from './agents/ipc'
import type { Shrink } from './agents/imageInput'
import { CsvRepository } from './csvRepository'
import { DirectoryWatcher } from './directoryWatcher'
import { FileOperations, type FileClipboard } from './fileOperations'
import type { Broadcast, Caller, Registry } from './host'
import { layoutDirectoryInRoot } from './layoutRepository'
import { listDir, listUpdates, statEntry, resolveInput, complete } from './localSource'
import type { MediaService } from './media/service'
import { registerSeedIpc } from './media/ipc'
import { readProjectLayout } from './projectLayout'
import { CanvasService } from './canvas/service'
import { canvasTools } from './canvas/tools'
import { localSearch } from './projectSearch'
import { homedir, userInfo } from 'node:os'
import { ProjectList } from './projects'
import { pathWithin } from './pathWithin'
import { ProjectHistoryService } from './recording/history'
import { ReplayJournal } from './recording/journal'
import { RecordingService } from './recording/service'
import { streamFile } from './streamFile'
import { binary } from './media/ffmpeg'
import type { CloudOptions } from './plugins/cloud'
import type { Offered, OfferSource } from './plugins/offers'
import { PluginService } from './plugins/service'
import { SkillStore } from './skills/store'
import { UsageService } from './usage/service'
import { WorksService } from './works/service'
import type { BrowserTask } from './douyin/agent'
import type { WebTask } from './web/browse'

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
}

export interface WorkspaceOptions {
  userData: string
  registry: Registry
  broadcast: Broadcast
  /** URL prefix the interface uses for project files, such as cfb:// */
  assets: string
  clipboard: FileClipboard
  trash(path: string): Promise<void>
  notify?(title: string, text: string, chosen: () => void): void
  thumbnail(path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string): Promise<Uint8Array | null>
  /** Makes a large picture smaller before a model gets it. Without it the files go out as they are. */
  shrink?: Shrink
  media(observe: MediaService['onObservation']): Promise<MediaService>
  openExternal?(url: string): Promise<void>
  browser?: BrowserTask
  web?: WebTask
  webDone?(session: object): void
  /** Where a new project goes unless the user chooses another place. */
  documents?: string
  /** Address of an opened plugin page, and where our plugins come from: a folder with them, or the list they are installed from. */
  plugins: { version?: string; key?(name: string): string; owner?(): string; gone?(key: string): void; pages(token: string): string; origins?(token: string): string; forget?(token: string): void; builtin?: string; cloud?: CloudOptions; offers?: Offered[]; offersFrom?: OfferSource }
  /** The token of the signed-in account, to publish works with. Without it nothing can be published. */
  account?(): string | null
  /** The folder with the skills that can be installed. */
  skillLibrary?: string
}

/** Everything behind the interface that does not need a native window. */
export class Workspace {
  root: string | null = null
  agents!: AgentService
  media!: MediaService
  readonly capture: RecordingService
  readonly history?: ProjectHistoryService
  readonly plugins: PluginService
  readonly projects: ProjectList
  readonly skills: SkillStore
  readonly canvas: CanvasService
  usage?: UsageService
  readonly works?: WorksService
  private watchers = new Map<string, DirectoryWatcher>()
  private fileTasks = new Map<string, FileTaskProgress>()
  constructor(private options: WorkspaceOptions) {
    this.capture = new RecordingService(join(options.userData, 'recordings'), () => this.root)
    try {
      this.history = new ProjectHistoryService(new ReplayJournal(join(options.userData, 'project-history')), () => this.historyStatus(),
        root => this.recording(root))
    } catch (error) { console.warn('Automatic project history unavailable', error) }
    if (options.account) this.works = new WorksService({ userData: options.userData, token: options.account, root: () => this.root, broadcast: options.broadcast, open: options.openExternal })
    this.canvas = new CanvasService({
      root: () => this.root, broadcast: options.broadcast,
      files: {
        list: async path => this.media.cards(this.root!, await listDir(path)),
        mkdir: (dir, name) => this.files!.createFolder(dir, name),
        move: (path, dir, name) => this.edited(path, () => this.files!.move(path, dir, name)),
        rename: (path, name) => this.edited(path, () => this.files!.rename(path, name)),
        rmdirEmpty: path => this.files!.removeEmptyFolder(path),
      },
    })
    this.skills = new SkillStore({ userData: options.userData, library: options.skillLibrary, root: () => this.root, broadcast: options.broadcast, trash: options.trash })
    this.plugins = new PluginService({
      userData: options.userData, owner: () => userInfo().username, ...options.plugins, root: () => this.root, broadcast: options.broadcast, usesProject: (plugin) => this.projects.uses(plugin), used: (path) => void this.projects.opened(path), 
      tools: async () => {
        const [BOHU_FFMPEG, BOHU_FFPROBE] = await Promise.all([binary('ffmpeg').catch(() => ''), binary('ffprobe').catch(() => '')])
        return { BOHU_FFMPEG, BOHU_FFPROBE }
      },
      entries: async dir => this.media.cards(this.root!, await listDir(dir)),
      openExternal: options.openExternal, thumbnail: options.thumbnail, trash: options.trash, notify: options.notify,
      onEdit: (root, path, phase) => phase === 'before' ? this.history?.beforeEdit(root, path) : this.history?.edit(root, [path]),
    })
    this.projects = new ProjectList(options.userData, { kinds: () => this.plugins.projectKinds(), documents: options.documents ?? homedir(), changed: () => options.broadcast('projects:changed') })
  }

  async start() {
    const { registry, userData } = this.options
    try { this.root = JSON.parse(await fs.readFile(join(userData, 'config.json'), 'utf8')).root ?? null } catch { this.root = null }
    if (this.root) {
      try { this.root = await fs.realpath(this.root); if (!(await fs.stat(this.root)).isDirectory()) this.root = null } catch { this.root = null }
    }
    this.media = await this.options.media((cwd, sessionId, fact) => {
      this.capture.observeGeneration(cwd, fact, sessionId)
      this.history?.generation(this.root, cwd, fact)
    })
    this.media.onCapabilities = () => this.options.broadcast('media:configured')
    this.registerFiles(registry)
    this.canvas.register(registry)
    this.works?.register(registry)
    this.projects.register(registry)
    await this.projects.start()
    if (this.root) await this.projects.opened(this.root)
    await this.plugins.start(registry)
    await this.skills.start(registry)
    registerSeedIpc(registry, this.options.broadcast, this.media, () => this.root, (id, cwd) => this.ownsSession(id, cwd))
    try {
      this.usage = new UsageService({ directory: userData, broadcast: this.options.broadcast, sessions: () => this.agents.snapshot().sessions, installed: () => this.agents.snapshot().installations, produced: () => this.media.produced(), root: () => this.root })
      this.usage.register(registry)
    } catch (error) { console.warn('Usage is not counted', error) }
    this.agents = new AgentService({
      usage: this.usage, shrink: this.options.shrink,
      directory: userData, currentRoot: () => this.root, media: this.media,
      // Read fresh each time: another device or a gift may have changed it.
      mediaBalance: async () => bohu.signedIn() ? (await bohu.status(true)).wallet?.media?.available : undefined, works: cwd => this.works?.tools(cwd) ?? {}, plugins: cwd => this.plugins.bridge(cwd), skillFiles: id => this.skills.files(id), pluginTools: (cwd, signal) => ({ ...this.plugins.agentTool(cwd, signal), ...this.plugins.offerTool() }), project: cwd => this.plugins.projectAgent(cwd), undoProject: (plugin, items, undo) => this.plugins.projectUndo(plugin, items, undo), canvas: canvasTools(this.canvas, () => this.agents.snapshot().sessions), browser: this.options.browser, web: this.options.web, webDone: this.options.webDone,
      emit: event => this.options.broadcast('agent:event', event),
    })
    await this.agents.initialize()
    await registerAgentIpc(registry, this.agents, { userData, currentRoot: () => this.root, openExternal: this.options.openExternal })
    this.agents.subscribe(session => this.capture.observeSession(session))
    this.agents.subscribe(session => this.history?.session(session))
  }

  ownsSession(id: string, cwd: string) {
    return !!this.agents?.snapshot().sessions.some(session => session.id === id && session.cwd === cwd)
  }
  get busy() {
    return !!this.agents?.hasActiveRuns || this.capture.status().active || !!this.media?.hasActiveJobs || !!this.works?.active ||
      [...this.fileTasks.values()].some(task => !taskFinished(task))
  }
  /** History is saved only for the project being recorded, whether the recording covers all of it or one folder. */
  private recording(root: string) {
    const { active, root: recorded } = this.capture.status()
    if (!active || !recorded) return false
    let real = root
    try { real = realpathSync(root) } catch { /* A removed folder is compared as written. */ }
    return pathWithin(real, recorded) || pathWithin(recorded, real)
  }
  /** Called once a recording has ended, whether or not it saved. */
  recordingStopped() {
    return this.history?.recordingStopped()
  }
  private historyStatus() {
    this.options.broadcast('history:active', !!this.root && !!this.history?.observing(this.root))
  }
  async openRoot(path: string) {
    await this.agents?.openProject(path)
    this.root = path
    await this.projects.opened(path)
    await this.plugins.openRoot(path)
    this.historyStatus()
    for (const watcher of this.watchers.values()) watcher.reset(path)
    await fs.mkdir(this.options.userData, { recursive: true })
    await fs.writeFile(join(this.options.userData, 'config.json'), JSON.stringify({ root: path }, null, 2))
    return statEntry(path, false)
  }

  /** 只允许访问当前根目录之内的路径 */
  inRoot(path: string): boolean {
    if (!this.root || typeof path !== 'string') return false
    const rel = relative(this.root, resolve(path))
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(/[/\\]/).includes('.canvas'))
  }

  /** 原文件支持 Range，视频可以拖进度。kind 为 local 或 agent-image。 */
  async serve(req: Request, kind: string, rest: string): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
    if (kind === 'plugin') return this.plugins.serve(req, rest)
    if (kind === 'agent-image') {
      const [session, name] = rest.split('/')
      try {
        const image = await this.agents.imageFile(session, name)
        return streamFile(req, image.path, image.type, image.size)
      } catch { return new Response('not found', { status: 404 }) }
    }
    const path = decodeURIComponent(rest)
    if (kind !== 'local' || !this.inRoot(path)) return new Response('forbidden', { status: 403 })
    let stat
    try { stat = await fs.stat(path) } catch { return new Response('not found', { status: 404 }) }
    if (!stat.isFile()) return new Response('not a file', { status: 400 })
    return streamFile(req, path, MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream', stat.size)
  }

  /** A file from a phone, written like one that was made here. */
  async receive(dir: string, name: string, data: AsyncIterable<Uint8Array>, expected?: number) {
    if (!this.inRoot(dir)) throw new Error('目标文件夹不在当前项目内')
    const root = this.root, path = await this.files!.receive(dir, name, data, expected)
    this.history?.edit(root, [path])
    return path
  }
  async inside(path: string) { return (await resolveInput(path, this.root)).inRoot }
  /** Projects that already have conversations here, ones of a plugin, and the open one. */
  knows(path: string) { return path === this.root || this.projects.brings(path) || this.agents.snapshot().sessions.some(s => s.projectRoot === path) }

  private files?: FileOperations
  /** Moving or renaming keeps the project's history connected to the file. */
  private async edited<T extends MoveResult>(path: string, work: () => Promise<T>): Promise<T> {
    const root = this.root
    await this.history?.beforeEdit(root, path)
    const result = await work()
    if (result.ok) { this.history?.edit(root, [path, result.path]); void this.works?.moved(path, result.path) }
    return result
  }
  private registerFiles({ handle }: Registry) {
    const { media, history } = this
    const files = this.files = new FileOperations(() => this.root, this.options.clipboard, this.options.trash)
    const csv = new CsvRepository(() => this.root, this.options.assets)
    const progress = (caller: Caller) => (task: FileTaskProgress) => {
      this.fileTasks.set(caller.id, task)
      caller.send('fs:taskProgress', task)
    }
    handle('history:active', () => !!(this.root && history?.observing(this.root)))
    handle('history:scene', (_, scene: CanvasScene, viewer?: string | null) => {
      if (scene?.root?.path === this.root) history?.scene(scene, viewer)
    })
    handle('csv:read', (_, path: string) => csv.read(path))
    handle('csv:edit', async (_, path: string, edit: import('@core/csvEdit').CsvEdit, revision: string) => {
      const root = this.root
      await history?.beforeEdit(root, path)
      const result = await csv.edit(path, edit, revision)
      history?.edit(root, [path])
      return result
    })
    handle('csv:schema', (_, path: string, schema: CsvSchema, revision: string | null) => csv.save(path, schema, revision))
    handle('csv:attachments', (_, path: string, references: string[]) => csv.attachments(path, references))
    handle('layout:read', async (_, dir: string) => {
      if (!this.root || !this.inRoot(dir)) throw new Error('布局目录不在当前素材库内')
      await layoutDirectoryInRoot(this.root, dir)
      return readProjectLayout(dir)
    })
    handle('layout:save', async (_, writes: LayoutWrite[]) => {
      try {
        if (!this.root || !Array.isArray(writes) || writes.length > 128) throw new Error('布局保存请求无效')
        const currentRoot = this.root
        for (const w of writes) {
          if (!this.inRoot(w.path)) throw new Error('布局目录不在当前素材库内')
          await layoutDirectoryInRoot(currentRoot, w.path)
        }
        if (this.root !== currentRoot) throw new Error('素材库已切换，请重试')
        return await this.canvas.save(writes)
      } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    })
    // The root is immediately listed by the canvas. Counting it here would
    // block the project switch on a second full directory enumeration.
    handle('fs:root', async () => (this.root ? statEntry(this.root, false) : null))
    handle('fs:resolve', async (_, input: string) => {
      const found = await resolveInput(input, this.root)
      return found.entry && found.inRoot && found.path !== this.root ? { ...found, entry: (await this.plugins.decorate([found.entry]))[0] } : found
    })
    handle('fs:complete', (_, input: string) => complete(input, this.root))
    handle('fs:setRoot', async (_, path: string) => {
      path = await fs.realpath(path).catch(() => path)
      const entry = await statEntry(path, false)
      return entry?.kind === 'dir' ? this.openRoot(path) : null
    })
    handle('fs:move', async (caller, src: string, destDir: string, exactName?: string) => {
      const result = await this.edited(src, () => files.move(src, destDir, exactName, progress(caller)))
      if (result.ok) void this.canvas.note('move', [src, result.path], `把「${basename(src)}」移到「${basename(destDir)}」`)
      return result
    })
    handle('fs:mkdir', (_, dir: string, name?: string) => files.createFolder(dir, name))
    handle('fs:rename', async (_, src: string, name: string) => {
      const result = await this.edited(src, () => files.rename(src, name))
      if (result.ok) void this.canvas.note('rename', [src, result.path], `把「${basename(src)}」改名为「${basename(result.path)}」`)
      return result
    })
    handle('fs:rmdirEmpty', (_, path: string) => files.removeEmptyFolder(path))
    handle('fs:createFile', async (_, dir: string, kind: NewFileKind) => {
      const root = this.root
      const result = await files.createFile(dir, kind)
      if (result.ok && result.path) history?.edit(root, [result.path])
      return result
    })
    handle('fs:saveImages', async (_, dir: string, folder: string, images: ImageWrite[]) => {
      const root = this.root
      const result = await files.saveImages(dir, folder, images)
      if (result.ok) history?.edit(root, result.paths)
      return result
    })
    handle('fs:trash', async (caller, path: string, expectedRevision?: string) => {
      const result = await files.trash(path, expectedRevision, progress(caller))
      if (result.ok) void this.canvas.note('trash', [path], `删除了「${basename(path)}」`)
      return result
    })
    handle('clip:files', (_, path: string, mode: 'copy' | 'cut') => files.copy(path, mode))
    handle('clip:state', () => files.clipboardState())
    handle('clip:paste', async (caller, dir: string) => {
      const root = this.root
      const result = await files.paste(dir, progress(caller))
      history?.edit(root, result.completed.map(c => c.path))
      return result
    })
    handle('fs:currentTask', caller => {
      const task = this.fileTasks.get(caller.id)
      return task && !taskFinished(task) ? task : null
    })
    const searches = new SearchIndex()
    handle('fs:search', async (caller, request: import('@core/projectSearch').SearchRequest) => {
      const root = this.root
      if (!root) throw Error('请先打开项目')
      const result = await searches.page(JSON.stringify([caller.id, root]), request, localSearch(root, media))
      if (root !== this.root) throw Error('项目已切换')
      return result
    })
    handle('fs:list', async (_, path: string) => {
      if (!this.inRoot(path)) throw new Error('路径不在当前根目录内')
      const root = this.root!
      return this.plugins.decorate(await media.cards(root, await listDir(path)))
    })
    handle('fs:listUpdates', async (_, path: string, names: string[]) => {
      if (!this.inRoot(path)) throw new Error('路径不在当前根目录内')
      const root = this.root!
      const update = await listUpdates(path, names)
      if (!update || root !== this.root) return null
      return { names: update.names, changed: await this.plugins.decorate(await media.cards(root, update.changed)) }
    })
    handle('fs:watch', (caller, root: string, paths: string[]) => {
      if (!this.root || root !== this.root || !Array.isArray(paths)) return
      let watcher = this.watchers.get(caller.id)
      if (!watcher) {
        watcher = new DirectoryWatcher(this.root, event => {
          caller.send('fs:changed', event)
          history?.changed(event)
        })
        this.watchers.set(caller.id, watcher)
        caller.onClose(() => { this.watchers.get(caller.id)?.dispose(); this.watchers.delete(caller.id) })
      }
      return watcher.setDirectories(paths.filter(p => this.inRoot(p)).slice(0, 4096))
    })
    handle('fs:thumb', (_, path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string) =>
      this.inRoot(path) ? this.options.thumbnail(path, mtime, fileSize, size, fileType, id) : null)
  }

  closeWatchers() { for (const watcher of this.watchers.values()) watcher.dispose() }
  async dispose() {
    this.closeWatchers()
    this.skills.dispose()
    this.works?.dispose()
    await this.plugins.dispose()
    await this.agents?.dispose().catch(error => console.error('Unable to save agent sessions', error))
    this.usage?.close()
    await this.canvas.flush()
    await Promise.all([this.capture.flush(), this.history?.close()]).catch(error => console.error('Unable to save replay', error))
  }
}
