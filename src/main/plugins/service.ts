import { promises as fs, readFileSync, watch, type FSWatcher } from 'node:fs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setMaxListeners } from 'node:events'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { PLUGIN_API, addsOf, appCall, insideCall, appManual, appStart, appTopics, createSuffix, extendStart, lintManifest, matchesName, may, onlyAdds, permissionPoints, pluginCalls, pluginGuide, pluginId, projectTools as projectToolList, requiredPermissions, type AppTopic, type PluginActivity, type EntryPlugin, type PluginPage as PluginOpen, type PluginCall, type PluginPoint, type PluginStatus, type PluginView, type ProjectKind, type ServerTarget, type LookKind, type PluginExtensionOffer, type PluginLoan, type PluginSignIn, type PluginManifest, type PluginUser, type WritablePoint } from '@core/plugins'
import { compareEntries } from '@core/directoryUpdates'
import { seedStatusLabel } from '@core/seed'
import { entryRevision, fileTypeOf, IGNORED_DIRS, type Entry } from '@core/types'
import { atomicFile } from '../projectStorage'
import { freeName } from '../localSource'
import { pathWithin } from '../pathWithin'
import { mark } from '../projects'
import { streamFile } from '../streamFile'
import type { HostedTools } from '../agents/hostedTools'
import type { Broadcast, Caller, Registry } from '../host'
import { browserReturn } from '../browserReturn'
import { hostLook, pageSheet, type HostLook } from '@core/pluginLook'
import { presetProblem } from '@core/draftPreset'
import type { ProjectChange } from '@core/agent'
import { PluginActivities } from './activity'
import { PluginCopies } from './copies'
import { devServer } from './devServer'
import { PluginExtensions } from './extensions'
import { AppRuns, type AppRun } from './apps'
import { Companion } from './companion'
import { PluginFiles } from './files'
import { forwarder, gateway, type Route } from './gateway'
import { PluginServer, PluginServers } from './server'
import { libraryWith, runner } from './page'
import { GUIDE, projectTools, readAnswer, toolName, type ProjectAgent } from './projectAgent'
import { PluginProcess, type ProcessOptions } from './process'
import type { Shown } from './catalog'
import { PluginCloud, type CloudOptions } from './cloud'
import { own } from './offered'
import { PluginOffers, type Offered, type OfferSource } from './offers'
import { PluginStore, devFolder, devKey, type ActivePlugin, type OfficialPlugin } from './store'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.ico': 'image/x-icon', '.avif': 'image/avif', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml',
}
export interface CheckResult { problems: string[]; notes: string[] }
/** Pages of other plugins inside one page. More than anybody looks at, and few enough to run. */
const MOST_INSIDE = 24
const secretWord = () => randomBytes(24).toString('hex')
const framesOf = (plugin: ActivePlugin) => plugin.manifest.points?.some((p) => p.pages) ? { frames: secretWord() } : {}
/** The main file of a project may not be there yet. */
const real = (path: string) => fs.realpath(path).catch(() => path)
/** It has nothing to do with the project that is open. */
const apart = (grant: Grant) => !!(grant.app || grant.project?.trial)
const markOf = (file: string) => fs.stat(file).then((s) => s.mtimeMs + ':' + s.size, () => '')
interface Grant { plugin: ActivePlugin; /** The copy it was opened from. */ code: string; /** It only draws a picture: no network and no process. */ picture?: true; view: PluginView; path: string; files: PluginFiles; caller?: Caller; root: string; process?: PluginProcess; watcher?: FSWatcher; /** Files the page saved a moment ago, as it left them. */ saved: Map<string, string>; others: Map<string, { watcher: FSWatcher; names: Map<string, string> }>; stop: AbortController; wrote: number; /** The page takes requests of a conversation. */ answers?: true; /** A page of its own. It belongs to no project, and `run` holds the process all of its pages share. */ app?: { /** Not there in a check, or while the plugin waits for an answer. */ run?: AppRun; data: string; trial?: true; /** It chooses for a new project. With a page of its own as well, it shares the process of that one. */ pick?: true; /** It shows one extension that is being written, and nothing else. */ only?: { key: string; /** A check, where there is nothing yet. */ empty?: true } }; phone?: boolean; /** The page of a project, and the absolute path of its main file. */ project?: { file: string; /** The folder of a check. It is not a project of the user. */ trial?: string }; /** Started for a check alone, with nothing in its folder. */ server?: PluginServer; /** What the addresses of pages it shows of other plugins begin with. Known from the start, so its own rules can name it. */ frames?: string; /** It is shown inside the page with this token, and only it knows the secret. */ inside?: { of: string; secret: string }; /** The plugins it uses, by their id: the one that runs, and the project the user chose. */ uses: Map<string, { key: string; root?: string; file?: string }> }

export interface PluginOptions {
  userData: string
  /** A folder with our plugins as they are in the repository, for the browser edition and for working on them. They are then not installed. */
  builtin?: string
  /** Whether the user has projects that this plugin shows. Its program then starts with the client. */
  usesProject?(plugin: string): boolean
  /** Plugins from repositories of their own that the user can install. */
  offers?: Offered[]
  /** Where the newest list of them is. */
  offersFrom?: OfferSource
  /** Of the application. Plugins can ask for a newer one. */
  version?: string
  /** A key that is always the same for one name and that nobody else gets. */
  key?(name: string): string
  /** In the browser of the system. */
  openExternal?(url: string): Promise<void>
  /** What colleagues know the user of this computer as. */
  owner?(): string
  /** The user removed a plugin. */
  gone?(key: string): void
  /** A project was chosen to keep the data of a plugin, so it belongs in the list. */
  used?(project: string): void
  /** Where our plugins are installed from. */
  cloud?: CloudOptions
  /** Address of one opened page, ending with a slash. A host of its own gives the page a process of its own. */
  pages(token: string): string
  /** Address of a page that gets an origin. It must not be the one of the application. Without this, no page gets one. */
  origins?(token: string): string
  /** Such a page is gone, and what the browser kept for it can go too. */
  forget?(token: string): void
  root(): string | null
  broadcast: Broadcast
  tools?(): Promise<Record<string, string>>
  /** One folder with what is known about generated files in it. */
  entries?(dir: string): Promise<Entry[]>
  thumbnail?(path: string, mtime: number, fileSize: number, size: number, fileType: string): Promise<Uint8Array | null>
  /** Shows a message of the system. `chosen` runs when somebody clicks it. */
  notify?(title: string, text: string, chosen: () => void): void
  /** Moves a deleted plugin where it can be found again. */
  trash?(path: string): Promise<void>
  onEdit?(root: string, path: string, phase: 'before' | 'after'): unknown
}

/** A page in a frame has no windows of its own. The plugin around it is asked to open what would be one. */
const OPENS = Buffer.from(`<script>(()=>{const go=u=>{try{parent.postMessage({open:new URL(u,document.baseURI).href},'*')}catch{}return null};window.open=go
addEventListener('click',e=>{const a=!e.defaultPrevented&&e.target.closest?.('a[href][target=_blank]');if(a){e.preventDefault();go(a.href)}})})()</script>`)

export class PluginService {
  store!: PluginStore
  private cloud?: PluginCloud
  /** Where our own plugins run from. It changes only while none of a plugin's pages is open. */
  private official: OfficialPlugin[] = []
  private switching?: Promise<unknown>
  private grants = new Map<string, Grant>()
  /** From the beginning of an address to the page that shows what is there. */
  private frames = new Map<string, string>()
  /** From the secret of a page inside another one to that page. What it reads and stores is only found behind the secret. */
  private secrets = new Map<string, string>()
  private extensions = new PluginExtensions({
    active: (wanted) => this.store.active(wanted), finished: ({ id, digest }) => { const own = this.store.get('user:' + id); return own?.state === 'on' && own.digest === digest }, dir: (plugin) => this.copies.of(plugin), failed: (plugin, text) => this.activity.note(plugin.key, 'error', text),
    known: (id) => { const p = this.store.list().find((p) => p.id === id); return p && { name: p.manifest?.name ?? this.offers?.name(id) ?? id } },
  })
  private answers = new Map<string, (result: { value?: unknown; error?: string }) => void>()
  private checks = new Map<string, (result: { errors: string[]; text: string; ready: boolean; over?: number }) => void>()
  private runnerFile = ''
  private activity: PluginActivities
  /** As the window last said, or what a new client looks like. */
  private looks = { now: hostLook({ settings: {}, locale: 'zh-CN' }, false), light: hostLook({ settings: {}, locale: 'zh-CN' }, false), dark: hostLook({ settings: {}, locale: 'zh-CN' }, true) }
  private dev = devServer({
    open: (caller, key) => this.openApp(caller, key), close: (token) => this.revoke(token), call: (caller, token, method, args) => this.call(caller, token, method as PluginCall, args),
    report: (caller, token, text) => this.note(this.use(caller, token), 'error', text.slice(0, 2000)), serve: (req, rest) => this.serve(req, rest),
    forward: { request: (...args) => this.forward.request(...args), upgrade: (...args) => this.forward.upgrade(...args) },
    within: (around, secret) => { const of = this.frames.get(around), token = this.secrets.get(secret); return !!of && { token: token && this.grants.get(token)?.inside?.of === of ? token : undefined } },
    look: (theme) => JSON.stringify(theme === 'dark' || theme === 'light' ? this.looks[theme] : this.looks.now),
  })
  private apps: AppRuns
  /** Requests of pages on their way to the program of their plugin, whichever server they came in at. */
  readonly forward = forwarder((token) => this.route(token))
  private gateway = gateway(this.forward)
  private servers: PluginServers
  private offers?: PluginOffers
  private copies!: PluginCopies
  private callers = new WeakSet<Caller>()
  constructor(private options: PluginOptions) {
    const told = new Map<string, NodeJS.Timeout>()
    /** Once for many changes in a row. */
    const tell = (channel: string, value: unknown) => {
      const id = channel + String(value ?? '')
      if (!told.has(id)) told.set(id, setTimeout(() => { told.delete(id); options.broadcast(channel, value ?? this.status()) }, 200).unref())
    }
    this.activity = new PluginActivities(join(options.userData, 'plugin-activity'), (key) => { tell('plugins:activity', key); this.mirror(key) })
    this.apps = new AppRuns({
      process: async (plugin, on) => {
        const data = await this.dataDir(plugin.data)
        return this.makeProcess(plugin, { data, target: await this.filesDir(data), idleMs: plugin.manifest.app?.background ? 0 : undefined, onEvent: on.event, onLog: on.log, onState: on.state, onNotify: (title, text) => this.notify(plugin, title, text) })
      },
      event: (run, name, value) => { for (const token of run.pages) this.grants.get(token)?.caller?.send('plugins:event', token, name, value) },
      note: (key, kind, text) => this.activity.note(key, kind, text),
      changed: () => tell('plugins:status', undefined),
    })
    this.servers = new PluginServers({
      prepare: (plugin) => this.program(plugin, plugin.data),
      pages: (key) => [...this.grants.values()].filter((g) => g.plugin.key === key && this.reaches(g) && !g.server || [...g.uses.values()].some((u) => u.key === key)).length,
      uses: (plugin) => !!options.usesProject?.(plugin),
      note: (key, kind, text) => this.activity.note(key, kind, text),
      changed: () => tell('plugins:status', undefined),
    })
  }
  /** What runs, and what it may write into. Other data of the plugin is not in there. */
  private async program(plugin: ActivePlugin, data: string) {
    const [dir, own] = await Promise.all([this.copies.of(plugin), this.dataDir(data)]), program = join(dir, plugin.manifest.server!.run[process.platform + '-' + process.arch as ServerTarget]!), to = join(own, 'server')
    await fs.mkdir(to, { recursive: true, mode: 0o700 })
    return { program, data: to, locale: this.looks.now.locale, key: this.options.key?.(data) }
  }
  /** Not for a page that only draws a picture. */
  private reaches(grant: Grant) { return !!grant.plugin.manifest.server && !grant.picture }
  private status() {
    const all: Record<string, PluginStatus> = this.apps.status(), order = ['off', 'running', 'waiting', 'failed']
    // One line for both kinds of programs: the one that needs looking at.
    for (const [key, own] of this.servers.status()) { const app = all[key]; all[key] = app && order.indexOf(app.backend) > order.indexOf(own.backend) ? { ...app, pages: own.pages } : own }
    return all
  }
  /** Where the requests of a page go. Nothing for a page that is over, or whose plugin may not run programs. */
  private route(address: string): Route | undefined {
    const [from, other] = address.split('/use/'), token = this.secrets.get(from) ?? from, grant = this.grants.get(token), lent = other === undefined ? undefined : grant?.uses.get(other)
    // The page around an extension knows where that one is, and must not reach its program.
    if (grant?.inside && grant.inside.secret !== from) return
    if (!grant || !this.live(grant) || !(other === undefined ? this.reaches(grant) : lent)) return
    const { signal } = grant.stop, file = grant.project?.file ?? grant.path, server = lent ? this.servers.get(lent.key) : grant.server ?? this.servers.get(grant.plugin.key), { id, name } = this.who(grant.caller)
    setMaxListeners(0, signal)
    const at = lent ? lent.root && { root: lent.root, file: lent.file! } : !grant.app && { root: grant.root, file }
    return { signal, ...(grant.caller?.guest && { device: grant.phone ? 'phone' as const : 'computer' as const }), where: () => server?.where() ?? Promise.reject(Error(lent ? '它用到的插件已停用' : '插件有变化，正在等待确认，本机程序暂时停止')),
      headers: { ...(at && { 'X-Bohu-Project': encodeURIComponent(at.root), 'X-Bohu-File': encodeURIComponent(at.file) }), ...(lent && { 'X-Bohu-From': grant.plugin.id }), 'X-Bohu-User': id, 'X-Bohu-User-Name': encodeURIComponent(name) },
      ...(this.originOf(grant.plugin, grant.view) && { origin: /^\w+:\/\/[^/]+/.exec(this.options.origins!(token))?.[0] }) }
  }
  /** For the page of a colleague. One that is switched off is not there. */
  shared(keys: string[]) { return this.store.running().flatMap(({ key, manifest: { app, name, look } }) => app && keys.includes(key) ? [{ key, name, ...(look?.color && { color: look.color }) }] : []) }
  /** The user of this computer, or a colleague. */
  private who(caller?: Caller): PluginUser { return caller?.guest ? { ...caller.guest, owner: false } : { id: 'owner', name: this.options.owner?.() ?? '', owner: true } }
  /**
   * A page wants to use another plugin. It works on one project that the user chose, the same for every page and person.
   * @param project the choice, made at the computer
   */
  private async borrow(grant: Grant, id: string, project?: string): Promise<PluginLoan> {
    if (!grant.plugin.manifest.uses?.includes(id) || grant.picture) throw Error('插件没有在 uses 里写上 ' + id)
    // One that comes with a project must not take the place of an installed one.
    const lender = this.lenders().find((p) => p.id === id), known = this.store.list().find((p) => p.id === id)
    if (!lender) return { state: known ? 'off' : 'missing', name: known?.manifest?.name ?? this.offers?.name(id) ?? id }
    const { key, manifest: { name, projects } } = lender, from = grant.plugin.key
    let at: { root: string; file: string } | undefined
    if (projects) {
      const before = this.store.lent(from, id), root = project ?? before, found = root && await mark(root)
      if (!found || found.plugin !== id) {
        if (project) throw Error('这个文件夹不是「' + name + '」的项目')
        return { state: 'choose', name, kinds: this.projectKinds().filter((k) => k.key === key) }
      }
      if (project && project !== before) {
        await this.store.lend(from, id, root)
        this.options.used?.(root)
        // Pages that are open elsewhere work on the project of before.
        if ([...this.grants.values()].some((g) => g !== grant && g.plugin.key === from && g.uses.has(id)) || grant.uses.has(id)) this.later('uses', 300, async () => { this.options.broadcast('plugins:changed', [from]) })
      }
      at = { root, file: join(root, found.file) }
    }
    if (grant.stop.signal.aborted) throw Error('插件页面已关闭')
    if (!grant.uses.has(id) || project !== undefined) this.activity.note(key, 'open', '「' + grant.plugin.manifest.name + '」开始使用' + (at ? '：' + basename(at.root) : ''))
    grant.uses.set(id, { key, ...at })
    this.servers.get(key)?.used()
    this.options.broadcast('plugins:status', this.status())
    return { state: 'ready', name, ...(at && { project: { name: basename(at.root) } }) }
  }
  /** A page that uses programs is open. The first one starts them. */
  private joined(grant: Grant) {
    if (this.reaches(grant) && !grant.server) this.servers.get(grant.plugin.key)?.used()
    if (grant.app?.run || this.reaches(grant)) this.options.broadcast('plugins:status', this.status())
  }
  /** Before a page gets its address: that is where it finds the program. */
  private async opening(plugin: ActivePlugin) { if (plugin.manifest.server || plugin.manifest.uses) await this.gateway.start() }

  async start(registry: Registry) {
    const { userData, builtin } = this.options
    const runtime = join(userData, 'plugin-runtime')
    await fs.mkdir(runtime, { recursive: true, mode: 0o700 })
    this.runnerFile = join(runtime, 'runner-' + createHash('sha256').update(runner).digest('hex').slice(0, 12) + '.mjs')
    await atomicFile(this.runnerFile, runner)
    this.copies = new PluginCopies(join(runtime, 'copies'))
    await this.copies.start()
    // Earlier versions of the application brought our plugins and left a copy here.
    void fs.rm(join(runtime, 'builtin'), { recursive: true, force: true }).catch(() => {})
    const ours = this.options.cloud?.plugins ?? own
    if (builtin) this.official = await this.folders(builtin).catch((error) => { console.warn('Our plugins are not available', error); return [] })
    this.store = new PluginStore(userData, () => this.official, (keys) => {
      // A page keeps the files it was opened with only in memory. Reopen it with the new version.
      for (const grant of this.grants.values()) if (keys.includes(grant.plugin.key)) void grant.process?.stop()
      this.apps.sync(this.store.running())
      this.servers.sync(this.store.running())
      this.rejoin(keys)
      this.dev.changed(keys)
      this.later('copies', 10_000, () => this.copies.tidy(new Set([...this.store.running().map((p) => p.digest), ...[...this.grants.values()].map((g) => g.plugin.digest)])))
      this.options.broadcast('plugins:changed', keys)
      this.regroup()
      for (const key of keys) this.examine(key)
    }, this.options.version, [...new Set([...ours, ...this.official].map((p) => p.id))])
    await this.store.start()
    // Any agent that works in this folder finds out how it is done, not only the ones started here.
    await atomicFile(join(this.store.own, 'README.md'), appManual + '\n## 放在哪\n\n这里是安装目录，每个插件一个文件夹，名称与编号相同。客户端会立即发现，用户在「插件」里确认后运行。\n\n开发时不要直接改这里：在自己的源码目录里写，plugin.json 和页面放在它的 plugin/ 里（或由构建生成到 dist/）。用唐伯虎打开源码目录，在侧边栏启用开发版，满意后点「安装」。\n').catch(() => {})
    const told = () => { this.options.broadcast('plugins:offersChanged'); this.regroup() }
    if (this.options.cloud && !builtin) {
      await this.store.adoptOwn(ours)
      this.cloud = new PluginCloud(join(runtime, 'cloud'), this.options.cloud, ours, { has: (id) => this.store.hasOwn(id), agreed: (id) => this.store.agreed(id), take: (id, permissions) => this.store.takeOwn(id, permissions), changed: () => this.settle(), told })
      await this.cloud.start()
      this.official = this.cloud.choose()
      await this.cloud.tidy()
      this.cloud.schedule()
    }
    this.register(registry)
    await this.store.scan(this.options.root())
    this.started = true
    this.servers.start()
    if (this.options.offers?.length || this.options.offersFrom) {
      const key = (id: string) => 'user:' + id
      this.offers = new PluginOffers(join(runtime, 'offers'), this.options.offers ?? [], this.options.version ?? '0.0.0', {
        installed: (id) => { const p = this.store.get(key(id)); return p && { version: p.manifest?.version, ours: p.from === 'offer:' + id, permissions: p.permissions, opens: p.opens, extends: p.manifest ? addsOf(p.manifest) : [] } },
        // Pages of other plugins that use it count as well.
        busy: (id) => [...this.grants.values()].some((g) => g.plugin.key === key(id) || [...g.uses.values()].some((u) => u.key === key(id))),
        place: async (id, dir, release) => {
          await this.store.put(id, 'offer:' + id, dir, release)
          this.activity.note(key(id), 'allow', '已安装 ' + JSON.parse(await fs.readFile(join(dir, 'plugin.json'), 'utf8')).version)
          await this.store.scan()
        },
        changed: told,
      }, undefined, this.options.offersFrom)
      await this.offers.start()
      this.offers.schedule()
    }
    if (this.store.sources().length) await this.serveDev()
    // The guide belongs to this version of the application.
    for (const source of this.store.sources()) void this.leave(source, 'guide.md', appManual).catch(() => {})
  }
  /**
   * After a change. A page that is open may hold work nobody saved, so it keeps its own version and can still save.
   * It is over only when the plugin was turned off or is gone.
   */
  private rejoin(keys: string[]) {
    for (const [token, grant] of [...this.grants]) {
      if (!keys.includes(grant.plugin.key)) continue
      const now = this.store.get(grant.plugin.key)
      // Switched off means at once, whatever the page is doing. The window asked about unsaved work before.
      if (now?.denied.some((p) => p === 'files' ? !grant.app : p !== 'background' && p !== 'agent' && grant.plugin.permissions.includes(p as never))) { this.revoke(token); continue }
      if (grant.app?.trial) continue
      if (!now || now.state === 'off') { this.revoke(token); continue }
      if (!grant.app) continue
      grant.app.run = this.apps.get(grant.plugin.key)
      grant.app.run?.pages.add(token)
    }
  }
  /** Whoever has an extension point looks again at what there is. */
  private regroup() { for (const [token, grant] of this.grants) if (grant.plugin.manifest.points && !grant.inside) grant.caller?.send('plugins:event', token, 'extensions', null) }
  /** One without a valid manifest is still listed, with its problems. */
  private async folders(dir: string): Promise<OfficialPlugin[]> {
    const from = await fs.realpath(dir), items = await fs.readdir(from, { withFileTypes: true })
    return items.filter((item) => item.isDirectory() && !item.name.startsWith('.')).map(({ name }) => ({ id: name, dir: join(from, name) }))
  }
  /** Moves to the best versions here. A plugin with an open page waits until the page is closed, so nobody's work is reloaded. */
  private settle() {
    if (!this.cloud) return
    const open = new Set([...this.grants.values()].map((g) => g.plugin.key)), before = new Map(this.official.map((p) => [p.id, p]))
    const next = this.cloud.choose().map((p) => before.has(p.id) && open.has('builtin:' + p.id) ? { ...before.get(p.id)!, update: p.update } : p)
    // Its version was taken back and there is no other one. The page that is open keeps it.
    for (const p of this.official) if (open.has('builtin:' + p.id) && this.store.hasOwn(p.id) && !next.some((n) => n.id === p.id)) next.push(p)
    if (next.length === before.size && next.every((p) => before.get(p.id)?.dir === p.dir && before.get(p.id)?.update?.version === p.update?.version)) return
    this.official = next
    const scan: Promise<unknown> = this.store.scan().catch(() => {}).finally(() => { if (this.switching === scan) this.switching = undefined })
    this.switching = scan
  }

  async openRoot(root: string) {
    // Pages of their own have nothing to do with the project and stay as they are.
    for (const [token, grant] of [...this.grants]) if (!grant.app) this.revoke(token)
    await this.store.scan(root)
  }

  // ---- What the canvas and the directory views see ----

  private find(name: string, folder: boolean, names?: Set<string>) {
    for (const plugin of this.store.active()) for (const view of plugin.manifest.views) {
      if (folder ? view.folders?.some((g) => matchesName(g, name)) || (view.folderWith && names?.has(view.folderWith)) : view.files?.some((g) => matchesName(g, name)))
        return { plugin, view }
    }
  }
  private get readsFolders() { return this.store.active().some((p) => p.manifest.views.some((v) => v.folderWith)) }

  /** Marks files a plugin opens and turns plugin folders into one item. */
  async decorate(entries: Entry[]): Promise<Entry[]> {
    if (!this.store || !this.store.active().length) return entries
    let folders = false
    const result = await Promise.all(entries.map(async (entry) => {
      const folder = entry.kind === 'dir'
      if (entry.seed || entry.seedSlot || (folder && IGNORED_DIRS.has(entry.name))) return entry
      let names: string[] | undefined
      let found = this.find(entry.name, folder)
      if (folder && (found || this.readsFolders)) {
        names = await fs.readdir(entry.path).catch(() => [])
        found ??= this.find(entry.name, true, new Set(names))
      }
      if (!found) return entry
      if (this.store.isPlain(entry.path)) return folder ? { ...entry, plainFolder: true as const } : entry
      const { plugin, view } = found
      const mark: EntryPlugin = { key: plugin.key, view: view.id, name: plugin.manifest.name, version: plugin.digest.slice(0, 12), ...(folder && { folder: true as const }), ...(view.thumbnail && { picture: true as const }) }
      if (!folder) return { ...entry, plugin: mark, ...(view.thumbnail && { fileType: 'plugin' as const }) }
      folders = true
      // The folder's own time does not change when a file inside is saved.
      const inside = await Promise.all(names!.filter((n) => !n.startsWith('.')).slice(0, 200).map((n) => fs.stat(join(entry.path, n)).catch(() => null)))
      const files = inside.filter((s) => s?.isFile())
      return { ...entry, kind: 'file' as const, childCount: undefined, plugin: mark, fileType: 'plugin' as const,
        mtime: Math.max(entry.mtime, ...inside.map((s) => s?.mtimeMs ?? 0)), size: files.reduce((n, s) => n + s!.size, 0) }
    }))
    return folders ? result.sort(compareEntries) : result
  }

  // ---- Opened pages ----

  private async grant(plugin: ActivePlugin, view: PluginView, path: string, caller?: Caller, hidden = false, more: Pick<Grant, 'project' | 'phone' | 'picture' | 'server'> & { root?: string } = {}) {
    const root = more.root ?? this.options.root()
    if (!root || !(hidden || this.allowed(path))) throw Error('文件不在当前项目内')
    const [target, project] = await Promise.all([fs.realpath(path), fs.realpath(root)])
    if (!pathWithin(project, target)) throw Error('文件不在当前项目内')
    const folder = (await fs.stat(target)).isDirectory()
    const has = (p: string) => plugin.permissions.includes(p as never)
    const token = randomBytes(24).toString('hex')
    const files = new PluginFiles({ target, folder, project, readonly: !!view.readonly, readProject: has('project:read') || has('project:write'), writeProject: has('project:write') })
    const code = await this.copies.of(plugin)
    await this.opening(plugin)
    this.unchanged(plugin)
    const grant: Grant = { plugin, code, view, path, files, caller, ...more, root, stop: new AbortController(), wrote: 0, saved: new Map(), others: new Map(), uses: new Map(), ...(!more.picture && framesOf(plugin)) }
    this.enter(token, grant)
    if (caller) this.watchTarget(grant, token, target, folder)
    this.joined(grant)
    return { token, folder }
  }
  /** Something was switched off while the page was being opened. */
  private unchanged(plugin: ActivePlugin) {
    const now = this.store.running().find((p) => p.key === plugin.key)
    if (!now || !plugin.permissions.every((p) => now.permissions.includes(p)) || (['views', 'projects'] as const).some((of) => plugin.manifest[of]?.length && !now.manifest[of]?.length)) throw Error('插件权限已变化，请重新打开')
  }
  private watchTarget(grant: Grant, token: string, target: string, folder: boolean) {
    let timer: NodeJS.Timeout | undefined
    const changed = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        // What the page saved itself is no news, unless someone else changed it right after.
        const own = Date.now() - grant.wrote <= 400, saved = [...grant.saved]
        grant.saved.clear()
        if (!own || (await Promise.all(saved.map(async ([file, mark]) => await markOf(file) !== mark))).some(Boolean)) grant.caller?.send('plugins:event', token, 'change', null)
      }, 150)
    }
    // Saving replaces a file, so a watch on the file itself would stay with the old one. Its folder sees every change.
    const name = basename(target).normalize(), seen = (_: string, file: string | null) => {
      // A whole project has much in it that is nobody's work.
      if (grant.project && file?.split(/[/\\]/).some((s) => s.startsWith('.') || IGNORED_DIRS.has(s))) return
      if (folder || !file || file.normalize() === name) changed()
    }
    try { grant.watcher = watch(folder ? target : dirname(target), { recursive: folder, persistent: false }, seen); grant.watcher.on('error', () => grant.watcher?.close()) } catch { /* The page can still reload by itself. */ }
  }
  /** Tells a page when another file it has read changes. Files of one folder share a watch. */
  private follow(grant: Grant, token: string, path: string, full: string) {
    const { caller } = grant, dir = dirname(full), known = grant.others.get(dir)
    if (!caller || grant.stop.signal.aborted) return
    if (known) return void known.names.set(basename(full).normalize(), path)
    if (grant.others.size >= 20) return
    const names = new Map([[basename(full).normalize(), path]]), waiting = new Map<string, NodeJS.Timeout>()
    try {
      const watcher = watch(dir, { persistent: false }, (_, file) => {
        for (const [name, path] of names) if (!file || file.normalize() === name) { clearTimeout(waiting.get(name)); waiting.set(name, setTimeout(() => caller.send('plugins:event', token, 'related', path), 150)) }
      })
      watcher.on('error', () => watcher.close())
      grant.others.set(dir, { watcher, names })
      // A new watch misses what happens in its first moments, so look once more when it surely runs.
      const mark = () => fs.stat(full).then((s) => s.mtimeMs + ':' + s.size, () => '')
      void mark().then((before) => setTimeout(() => void mark().then((now) => { if (now !== before && this.grants.get(token) === grant) caller.send('plugins:event', token, 'related', path) }), 600).unref())
    } catch { /* The page can still read again by itself. */ }
  }
  private allowed(path: string) {
    const root = this.options.root()
    return !!root && typeof path === 'string' && pathWithin(root, path) && !relative(root, path).split(sep).some((s) => s.startsWith('.'))
  }
  private enabled(key: string) {
    const plugin = this.store.active().find((p) => p.key === key)
    if (!plugin) throw Error('插件未启用')
    return plugin
  }
  async open(caller: Caller | undefined, key: string, viewId: string, path: string, hidden = false): Promise<PluginOpen> {
    // The files may have changed since the last look, and agreement covers exact content.
    if (!key.startsWith('builtin:')) await this.store.scan()
    else await this.switching
    const plugin = this.enabled(key), view = plugin.manifest.views.find((v) => v.id === viewId)
    if (!view) throw Error('插件没有这个视图')
    const { token, folder } = await this.grant(plugin, view, path, caller, hidden)
    if (caller) { this.follows(caller); this.activity.note(key, 'open', '打开 ' + basename(path)) }
    const origin = this.originOf(plugin, view)
    return { token, me: this.who(caller), base: (origin ? this.options.origins! : this.options.pages)(token), page: view.entry, key, view: viewId, title: view.title, readonly: !!view.readonly, folder, ...(view.bare && plugin.scope === 'builtin' && { bare: true }), ...(origin && { origin: true }), name: basename(path), ...this.whereabouts(plugin, path), version: plugin.digest.slice(0, 12) }
  }
  /** What a folder can be instead of an ordinary project, one plugin for each kind. */
  private showing() { return this.store?.active((p) => !!p.manifest.projects) ?? [] }
  projectKinds(): ProjectKind[] {
    return this.showing().flatMap(({ key, id, manifest }) => manifest.projects!.map((p) => ({ key, plugin: id, kind: p.id, title: p.title, create: p.create, ...(p.about && { about: p.about }), files: p.files, suffix: createSuffix(p), ...(p.pick && { pick: true as const }), ...(p.tabs && { tabs: p.tabs }), ...(p.agent?.examples && { examples: p.agent.examples }), ...(p.locales && { locales: p.locales }) })))
  }
  /** The page for the project that is open. It ends with the project, like the views of its files do. */
  async openProject(caller: Caller | undefined, { phone = false }: { phone?: boolean } = {}): Promise<PluginOpen> {
    const root = this.options.root(), found = root && await mark(root)
    if (!root || !found) throw Error('当前项目不是由插件打开的')
    // The files may have changed since the last look, and agreement covers exact content.
    await this.store.scan()
    await this.switching
    const plugin = this.showing().find((p) => p.id === found.plugin), kind = plugin?.manifest.projects!.find((k) => k.id === found.kind)
    if (!plugin || !kind) throw Error(this.missing(found.plugin))
    const page = await this.projectPage(plugin, kind, root, found.file, { caller, phone })
    if (this.options.root() !== root) { this.revoke(page.token); throw Error('项目已切换，请重新打开') }
    this.activity.note(plugin.key, 'open', '打开项目 ' + basename(root), { phone })
    return page
  }
  /** Why no plugin opens a project, in words that say what to do. */
  private missing(id: string) {
    const known = this.store.list().filter((p) => p.id === id && p.manifest?.projects), name = known[0]?.manifest?.name ?? id
    const broken = known.find((p) => p.state === 'invalid'), waiting = known.find((p) => p.state === 'changed')
    return !known.length ? `这个项目需要插件「${id}」，请先安装它` : known.some((p) => p.state === 'on' && p.denied.includes('files')) ? `插件「${name}」的权限「${permissionPoints.files.label}」已关闭`
      : known.some((p) => p.state === 'on') ? `插件「${name}」的这个版本打不开这种项目，请更新插件` : waiting ? `插件「${name}」有变化，请在「插件」里确认` : broken ? `插件「${name}」不能运行。${broken.problems[0]}` : `插件「${name}」没有启用`
  }
  private async projectPage(plugin: ActivePlugin, kind: NonNullable<ActivePlugin['manifest']['projects']>[number], root: string, file: string, { caller, trial, ...more }: { caller?: Caller; trial?: string } & Pick<Grant, 'phone' | 'server'>): Promise<PluginOpen> {
    const { token } = await this.grant(plugin, { id: kind.id, title: kind.title, entry: kind.entry }, root, caller, true, { ...more, project: { file: join(root, file), ...(trial && { trial }) }, root })
    if (caller) this.follows(caller)
    return { token, me: this.who(caller), base: this.options.pages(token), page: kind.entry, key: plugin.key, view: kind.id, title: kind.title, name: basename(root), readonly: false, folder: true, version: plugin.digest.slice(0, 12), project: true }
  }
  /** Files of a page of its own. What only its process may see lies beside them. */
  private async filesDir(data: string) {
    const dir = join(data, 'files')
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    return dir
  }
  /** Whether an address still leads somewhere. Pages of a project end with it, the others do not. */
  private live(grant?: Grant) { return !!grant && (apart(grant) || grant.root === this.options.root()) }
  /**
   * Opens a page of its own.
   * @param trial a check: a folder with nothing in it, a process of its own and no trace in the list
   */
  async openApp(caller: Caller | undefined, key: string, { phone = false, trial, server }: { phone?: boolean; trial?: string; server?: PluginServer } = {}): Promise<PluginOpen> {
    if (!key.startsWith('builtin:')) await this.store.scan()
    else await this.switching
    const plugin = this.store.running().find((p) => p.key === key)
    if (!plugin) throw Error('插件未启用')
    const { app } = plugin.manifest
    if (!app) return this.openTry(plugin, caller, trial)
    if (phone && app.phone === false) throw Error('这个插件只适合在电脑上使用')
    const data = trial ?? await this.dataDir(plugin.data), run = trial ? undefined : this.apps.get(key)
    if (!trial && !run) throw Error('插件未启用')
    return this.ownPage(plugin, app.entry, data, { caller, phone, trial: !!trial, server, run })
  }
  // ---- Writing something for another plugin ----

  /** Points that bring a kit, so that something can be written for them here. */
  private kits() {
    return this.store.active((p) => p.scope !== 'project' && !!p.manifest.points).flatMap((plugin) => plugin.manifest.points!.flatMap((point) => point.kit ? [{ plugin, point, kit: point.kit, name: plugin.id + '/' + point.id }] : []))
  }
  private writable(): WritablePoint[] { return this.kits().map(({ plugin, point, name }) => ({ point: name, plugin: plugin.key, name: plugin.manifest.name, title: point.title, ...(point.gives && { gives: point.gives }) })) }
  /**
   * One that only adds to another plugin has nothing of its own to show. While it is written, a page of that plugin
   * shows it in use. The page is a trial: it gets nothing but this one extension and nothing of what the user has.
   */
  private async openTry(plugin: ActivePlugin, caller: Caller | undefined, check?: string) {
    const points = addsOf(plugin.manifest), kit = plugin.scope === 'dev' ? this.kits().find((k) => points.includes(k.name)) : undefined
    if (!kit) throw Error(points.length ? '它没有自己的界面，在它扩展的插件里使用' : '插件没有独立界面')
    const data = check ?? await this.dataDir(plugin.data + '.try'), page = await this.ownPage(kit.plugin, kit.kit + '/try.html', data, { caller, phone: false, trial: true, only: { key: plugin.key, ...(check && { empty: true as const }) } })
    return { ...page, page: page.page + (check ? '#check' : ''), title: plugin.manifest.name, name: plugin.manifest.name }
  }
  /** What another plugin makes of it, and whether its pages work there. */
  private async checkExtends(plugin: ActivePlugin): Promise<CheckResult> {
    const states = (await this.extensions.about(plugin)).filter((e) => e.plugin === plugin.key), problems = states.flatMap((e) => e.state === 'on' ? [] : [`extends 里的 ${e.point}「${e.title ?? e.id}」：${e.state === 'missing' ? '没有安装「' + e.to.name + '」' : e.state === 'off' ? '「' + e.to.name + '」停用着' : e.problem}`]), notes: string[] = []
    const points = new Set(states.filter((e) => e.state === 'on').map((e) => e.point))
    if (!this.kits().some((k) => points.has(k.name))) return { problems, notes }
    const trial = await fs.mkdtemp(join(this.options.userData, 'plugin-runtime', 'check-'))
    let page: PluginOpen | undefined
    try {
      page = await this.openTry(plugin, undefined, trial)
      const outcome = await this.tryPage(page, 40_000)
      if (!outcome) notes.push('没有打开的窗口，只检查了清单，没有运行界面。')
      else { problems.push(...new Set(outcome.errors)); if (!outcome.ready) problems.push('试用页在加载时中断'); notes.push('试用的结果（节选）：' + outcome.text.slice(0, 2500)) }
    } catch (error) { problems.push((error as Error).message) }
    finally { if (page) this.revoke(page.token); await fs.rm(trial, { recursive: true, force: true }).catch(() => {}) }
    return { problems, notes }
  }
  /** What a new one begins with: the small example of the plugin it is for, under its own name. */
  private async starterOf(point: string, id: string, name: string) {
    const kit = this.kits().find((k) => k.name === point)
    if (!kit) throw Error('没有可以写的扩展点 ' + point + '，请先安装并启用提供它的插件')
    const root = join(await this.copies.of(kit.plugin), kit.kit, 'starter'), files: Record<string, string> = {}
    for (const item of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
      if (!item.isFile()) continue
      const path = relative(root, join(item.parentPath, item.name)).split(sep).join('/')
      if (Object.keys(files).length >= 40) throw Error('扩展点的样板文件太多')
      files['plugin/' + path] = await fs.readFile(join(root, path), 'utf8')
    }
    const manifest = JSON.parse(files['plugin/plugin.json'].replaceAll('{{name}}', () => JSON.stringify(name).slice(1, -1)).replaceAll('{{id}}', id))
    return { ...files, 'AGENTS.md': agentsFile(name), 'CLAUDE.md': '@AGENTS.md\n', '.gitignore': 'node_modules/\n.DS_Store\n.canvas/\n', 'plugin/plugin.json': JSON.stringify({ id, name, version: '0.1.0', api: PLUGIN_API, ...manifest }, null, 2) + '\n' }
  }
  /** What the plugins it adds to say about that. Short files, read at once since a conversation is set up without waiting. */
  private pointDocs(wanted: (name: string) => boolean) {
    const found = this.store.active((p) => p.scope !== 'project' && !!p.manifest.points).flatMap((plugin) => plugin.manifest.points!.filter((p) => p.docs && wanted(plugin.id + '/' + p.id)).map((p) => ({ plugin, file: p.docs! })))
    return found.flatMap(({ plugin, file }) => { try { return [readFileSync(join(plugin.dir, file), 'utf8').slice(0, 30_000)] } catch { return [] } }).join('\n\n')
  }

  /** The page in which the user chooses what a new project is about. There is no project yet, so it is a page of its own. */
  async openPick(caller: Caller, key: string, kindId: string): Promise<PluginOpen> {
    if (caller.guest) throw Error('请在电脑上新建项目')
    if (!key.startsWith('builtin:')) await this.store.scan()
    else await this.switching
    const plugin = this.showing().find((p) => p.key === key), kind = plugin?.manifest.projects!.find((k) => k.id === kindId)
    if (!plugin || !kind?.pick) throw Error('插件未启用')
    return { ...await this.ownPage(plugin, kind.pick, await this.dataDir(plugin.data), { caller, phone: false, pick: true }), title: kind.title, pick: true }
  }
  private enter(token: string, grant: Grant) { this.grants.set(token, grant); if (grant.frames) this.frames.set(grant.frames, token); if (grant.inside) this.secrets.set(grant.inside.secret, token) }
  private async ownPage(plugin: ActivePlugin, entry: string, data: string, { caller, phone, trial, server, run, pick, only, inside }: { caller?: Caller; phone: boolean; trial?: boolean; pick?: boolean; only?: { key: string; empty?: true }; server?: PluginServer; run?: AppRun; inside?: Grant['inside'] }): Promise<PluginOpen> {
    const { key } = plugin, target = await fs.realpath(await this.filesDir(data)), token = randomBytes(24).toString('hex'), title = plugin.manifest.name, code = await this.copies.of(plugin)
    await this.opening(plugin)
    this.unchanged(plugin)
    const grant: Grant = { plugin, code, view: { id: 'app', title, entry }, path: target, caller, root: '', stop: new AbortController(), wrote: 0, saved: new Map(), others: new Map(), uses: new Map(), app: { run, data, ...(trial && { trial: true as const }), ...(pick && { pick: true as const }), ...(only && { only }) }, phone, server, ...(inside ? { inside } : framesOf(plugin)),
      files: new PluginFiles({ target, folder: true, project: target, readonly: false, readProject: false, writeProject: false }) }
    // The page around it may have been closed while this one was made.
    if (inside && !this.live(this.grants.get(inside.of))) throw Error('插件页面已关闭')
    // Counted now, with nothing in between: many may have been asked for at once.
    if (inside && [...this.grants.values()].filter((g) => g.inside?.of === inside.of).length >= MOST_INSIDE) throw Error('同时打开的扩展界面太多，请先关闭一些')
    this.enter(token, grant)
    if (caller) { this.watchTarget(grant, token, target, true); this.follows(caller) }
    if (run) {
      // It may have been replaced while the copy was made.
      grant.app!.run = this.apps.get(key)
      grant.app!.run?.pages.add(token)
      if (!inside) this.activity.note(key, 'open', '打开界面', { phone })
    }
    if (!trial) this.joined(grant)
    return { token, me: this.who(caller), base: this.options.pages(token), page: entry, key, view: 'app', title, name: title, readonly: false, folder: true, version: plugin.digest.slice(0, 12), app: true, ...(inside && { inside: true as const }), ...(plugin.permissions.includes('network') && { online: true as const }) }
  }

  // ---- Pages inside a page of another plugin ----

  /**
   * Opens a page of an extension for the page that has the point. That page only learns where to show it. What the
   * extension may do in this application hangs on a secret that is served to the extension alone.
   */
  private async openInside(token: string, grant: Grant, key: string, name: string) {
    const [point] = key.split(' ').slice(-2)
    if (!grant.frames || !grant.plugin.manifest.points?.some((p) => p.id === point && p.pages)) throw Error('插件没有带界面的扩展点 ' + point)
    const found = (await this.additions(grant, point)).find((f) => f.item.key === key), entry = found?.addition.pages && Object.hasOwn(found.addition.pages, name) ? found.addition.pages[name] : undefined
    if (!found) throw Error('这个扩展已停用或卸载')
    if (!entry) throw Error('扩展「' + found.plugin.manifest.name + '」没有界面 ' + name)
    const { plugin } = found, page = await this.ownPage(plugin, entry, grant.app?.only?.empty ? join(grant.app.data, 'inside') : await this.dataDir(plugin.data), { caller: grant.caller, phone: !!grant.phone, run: this.apps.get(plugin.key), inside: { of: token, secret: secretWord() } })
    this.activity.note(plugin.key, 'open', '在「' + grant.plugin.manifest.name + '」里打开' + (found.addition.title ? ' ' + found.addition.title : ''), { phone: grant.phone })
    return page
  }
  /** The same over the window instead of inside the page. The window makes the frame, so it has to learn the address from here and not from the page. */
  private async openDialog(caller: Caller, token: string, key: string, name: string): Promise<PluginOpen> {
    const grant = this.use(caller, token), page = await this.openInside(token, grant, key, name)
    return { ...page, base: this.options.pages(grant.frames!) + page.token + '/' }
  }
  /**
   * What a page finds at one of its points. A check has none: it must not touch data the user has. A colleague was let in to
   * this plugin alone, so one that also has a page and data of its own stays out until it is shared itself.
   */
  private async additions(grant: Grant, point: string) {
    const only = grant.app?.only
    if (only) return (await this.extensions.list(grant.plugin, point)).filter((f) => f.plugin.key === only.key)
    if (grant.app?.trial || grant.project?.trial) return []
    const all = await this.extensions.list(grant.plugin, point)
    return grant.caller?.guest ? all.filter((f) => !f.plugin.manifest.app) : all
  }
  /** A page inside another one asks the window to connect it. */
  private insideOf(caller: Caller, token: string, secret: string): PluginOpen {
    this.use(caller, token)
    const found = [...this.grants].find(([, g]) => g.inside?.of === token && g.inside.secret === secret)
    if (!found) throw Error('插件页面已失效，请重新打开')
    const [own, { plugin, view }] = found, title = plugin.manifest.name
    return { token: own, me: this.who(caller), base: '', page: view.entry, key: plugin.key, view: view.id, title, name: title, readonly: false, folder: true, version: plugin.digest.slice(0, 12), app: true, inside: true }
  }
  /** Ours that could be installed for a point of this plugin. */
  private extensionOffers(plugin: ActivePlugin, point: string): PluginExtensionOffer[] {
    return (this.offers?.list() ?? []).filter((o) => o.extends?.includes(plugin.id + '/' + point)).flatMap(({ id, name, about, color, icon, installed, unavailable }) => {
      const off = installed && this.store.get('user:' + id)?.state === 'off'
      return installed ? off ? [{ id, name, about, color, ...(icon && { icon }), off: true as const }] : [] : unavailable ? [] : [{ id, name, about, color, ...(icon && { icon }) }]
    })
  }
  /** Pages end with the window that shows them. */
  private follows(caller: Caller) {
    if (this.callers.has(caller)) return
    this.callers.add(caller)
    caller.onClose(() => { for (const [token, grant] of [...this.grants]) if (grant.caller === caller) this.revoke(token) })
  }
  private originOf(plugin: ActivePlugin, view: PluginView) { return !!view.origin && !!this.options.origins && plugin.scope === 'builtin' }
  private whereabouts(plugin: ActivePlugin, path: string) {
    return plugin.permissions.some((p) => p.startsWith('project:')) ? { path: relative(this.options.root()!, path).split(sep).join('/') } : {}
  }
  private revoke(token: string) {
    const grant = this.grants.get(token)
    if (!grant) return
    this.grants.delete(token)
    if (grant.inside) this.secrets.delete(grant.inside.secret)
    if (grant.frames) {
      this.frames.delete(grant.frames)
      for (const [inner, g] of [...this.grants]) if (g.inside?.of === token) this.revoke(inner)
    }
    grant.stop.abort()
    grant.watcher?.close()
    for (const { watcher } of grant.others.values()) watcher.close()
    void grant.process?.close()
    const run = grant.app?.run
    if (run?.pages.delete(token) && !grant.inside) this.activity.note(grant.plugin.key, 'close', '关闭界面', { phone: grant.phone })
    if (this.reaches(grant) && !grant.server) this.servers.get(grant.plugin.key)?.left()
    for (const { key } of grant.uses.values()) this.servers.get(key)?.left()
    if (run || this.reaches(grant) || grant.uses.size) this.options.broadcast('plugins:status', this.status())
    if (this.originOf(grant.plugin, grant.view)) this.options.forget?.(token)
    if (grant.plugin.scope === 'builtin') this.settle(); else if (grant.plugin.from?.startsWith('offer:') || grant.uses.size) void this.offers?.settle()
  }
  private use(caller: Caller, token: string) {
    const grant = this.grants.get(token)
    if (!grant || (grant.caller && grant.caller !== caller) || !this.live(grant)) throw Error('插件页面已失效，请重新打开')
    return grant
  }

  /** Sign-ins that wait for the browser, by page. */
  private signing = new Map<string, { cancel(): void; again(): Promise<void> }>()
  /** Has the user sign in to a website of the plugin. What comes back is of use only to whoever holds the verifier. */
  private async signIn(caller: Caller, token: string, raw: unknown): Promise<PluginSignIn> {
    const grant = this.use(caller, token), { plugin } = grant, open = this.options.openExternal, name = plugin.manifest.name
    if (!open || caller.guest || grant.phone) throw Error('请在电脑上的唐伯虎里登录')
    if (!plugin.manifest.signIn) throw Error('插件没有在 signIn 里写上要登录的网站')
    if (!may(this.store.get(plugin.key) ?? plugin, 'account')) throw Error('插件「' + name + '」的权限「' + permissionPoints.account.label + '」已关闭')
    const [{ url, state }] = pluginCalls['ui.signIn'].args.parse([raw]), allowed = plugin.manifest.signIn
    this.signing.get(token)?.cancel()
    const back = await browserReturn({ path: '/auth-callback', state, wait: 10 * 60_000, done: { title: '已登录「' + name + '」', text: '可以关闭这个页面，回到唐伯虎继续。' } })
    const stop = () => back.cancel()
    try {
      if (grant.stop.signal.aborted) throw Error('插件页面已关闭')
      const to = new URL(url.replace('{redirect}', encodeURIComponent(back.redirect)))
      if (!allowed.includes(to.origin) || to.username || to.password) throw Error('插件要打开的网站不在 signIn 里：' + to.origin)
      const say = (failed: boolean) => caller.send('plugins:browser', token, { url: to.href, failed })
      const own = { cancel: stop, again: async () => { say(false); try { await open(to.href) } catch { say(true) } } }
      this.signing.set(token, own)
      grant.stop.signal.addEventListener('abort', stop, { once: true })
      // Not awaited: a browser that hangs, or none at all, must not keep someone from opening the address by hand.
      void own.again()
      const answer = await back.answer.finally(() => { if (this.signing.get(token) === own) this.signing.delete(token) })
      this.activity.note(plugin.key, 'allow', '已在浏览器里登录 ' + to.host)
      return { ...answer, redirect: back.redirect }
    } finally { back.cancel(); grant.stop.signal.removeEventListener('abort', stop) }
  }

  private async call(caller: Caller, token: string, method: PluginCall, raw: unknown[]) {
    const grant = this.use(caller, token), spec = Object.hasOwn(pluginCalls, method) ? pluginCalls[method] : undefined
    // Without a window that could ask, only what was chosen before can be used.
    if (method === 'plugins.use') {
      const loan = await this.borrow(grant, pluginId.parse(raw?.[0]))
      if (loan.state === 'ready') return loan
      throw Error(loan.state === 'choose' ? '请先在电脑上打开它，选好「' + loan.name + '」的数据放在哪里' : '它需要插件「' + loan.name + '」，请先在电脑上' + (loan.state === 'off' ? '启用' : '安装'))
    }
    if (!spec || 'ui' in spec) throw Error('没有这个接口：' + method)
    if (grant.inside && !insideCall(method)) throw Error(method + ' 不能在扩展的界面里使用')
    if (grant.app && !appCall(method)) throw Error(method + ' 需要打开项目里的文件，独立界面不能使用')
    if ('only' in spec && !grant.app) throw Error('没有这个接口：' + method)
    const parsed = (spec.args as z.ZodType<any[]>).safeParse(Array.isArray(raw) ? raw : [])
    if (!parsed.success) throw Error(method + ' 的参数无效：' + parsed.error.issues.map((i) => i.message).join('；'))
    const [a, b, c] = parsed.data, { files } = grant
    const plain = <T>(work: Promise<T>) => work.catch((error) => {
      // System errors name the full path on this computer.
      const code = (error as NodeJS.ErrnoException).code
      throw code && code !== 'ERR_ACCESS_DENIED' ? Error(code === 'ENOENT' ? '文件不存在' : code === 'EACCES' || code === 'EPERM' ? '没有权限' : '文件操作失败（' + code + '）') : error
    })
    switch (method) {
      case 'files.read': {
        const result = await plain(files.read(a))
        if (typeof a === 'string' && a.startsWith('project:')) this.follow(grant, token, a, await files.locate(a))
        return result
      }
      case 'files.list': return plain(files.list(a))
      case 'files.write': case 'files.remove': {
        const path = await files.locate(a, true)
        if (!apart(grant)) await this.options.onEdit?.(grant.root, path, 'before')
        grant.wrote = Date.now()
        const result = method === 'files.write' ? await plain(files.write(a, b, c)) : undefined
        if (!result) await plain(files.remove(a))
        await this.wrote(grant, path)
        return result && { revision: result.revision }
      }
      case 'project.media': return this.media(grant, a)
      case 'project.find': return this.search(grant, (name) => a.some((pattern: string) => matchesName(pattern, name)))
      case 'project.siblings': return this.siblings(grant)
      case 'storage.get': return (await this.storage(await this.keeps(grant)))[a] ?? null
      case 'storage.set': {
        await this.setStorage(await this.keeps(grant), a, b)
        // The same page may be open on another device.
        for (const token of grant.app?.run?.pages ?? []) { const other = this.grants.get(token); if (other !== grant) other?.caller?.send('plugins:event', token, 'storage', a) }
        return
      }
      case 'notify.show': if (!grant.app?.trial) this.notify(grant.plugin, a, b ?? ''); return
      case 'log.write': return this.note(grant, 'log', a)
      case 'settings.get': return plain(new Companion(a ? await this.other(grant, a, false) : this.item(grant), grant.plugin.id).get())
      case 'settings.set': {
        if (grant.view.readonly) throw Error('此视图只能查看，不能修改')
        const path = c ? await this.other(grant, c, true) : this.item(grant), result = await plain(new Companion(path, grant.plugin.id).set(a, b))
        for (const [open, g] of this.grants) if (g !== grant && g.plugin.id === grant.plugin.id && await real(this.item(g)) === await real(path)) g.caller?.send('plugins:event', open, 'settings', null)
        return result
      }
      case 'settings.lost': return plain(new Companion(this.item(grant), grant.plugin.id).lost())
      case 'settings.adopt': return plain(new Companion(this.item(grant), grant.plugin.id).adopt(a))
      case 'presets.list': return this.presets(grant.plugin.id)
      case 'extensions.list': return (await this.additions(grant, a)).map((f) => f.item)
      case 'extensions.open': { const page = await this.openInside(token, grant, a, b); return { id: page.token, page: page.page } }
      case 'extensions.close': if (this.grants.get(a)?.inside?.of === token) this.revoke(a); return
      case 'extensions.offers': return this.extensionOffers(grant.plugin, a)
      case 'agent.ready': grant.answers = true; return
      case 'agent.answer': return void this.answers.get(a)?.(b)
      case 'backend.call': {
        const from = Date.now()
        try {
          const value = await (await this.backend(grant, token)).call(a, b, grant.stop.signal)
          this.note(grant, 'call', a, Date.now() - from)
          return value
        } catch (error) { if (!grant.stop.signal.aborted) this.note(grant, 'error', a + '：' + (error as Error).message); throw error }
      }
    }
  }
  /** What settings belong to, and what the page is about. */
  private item(grant: Grant) { return grant.project?.file ?? grant.path }
  private notified = new Map<string, number[]>()
  /** It says who speaks. Three in a minute reach the user, more would only be noise. */
  private notify(plugin: ActivePlugin, title: string, text: string) {
    // Asked each time, so it takes effect without starting anything again.
    const now = this.store.get(plugin.key)
    if (!now || !may(now, 'notify')) return this.activity.note(plugin.key, 'log', '通知已关闭，没有显示：' + title.slice(0, 100))
    const recent = (this.notified.get(plugin.key) ?? []).filter((at) => Date.now() - at < 60_000)
    if (recent.length >= 3) return this.activity.note(plugin.key, 'error', '一分钟内最多三条通知，这条没有显示：' + title.slice(0, 100))
    this.notified.set(plugin.key, [...recent, Date.now()])
    this.activity.note(plugin.key, 'log', '通知：' + [title, text].filter(Boolean).join(' · ').slice(0, 300))
    this.options.notify?.((plugin.manifest.name + '：' + title).slice(0, 120), text.slice(0, 300), () => this.options.broadcast('plugins:reveal', plugin.key))
  }
  /** Not for a check, which is not something that happened to the user's plugin. */
  private note(grant: Grant, kind: 'call' | 'write' | 'log' | 'error', text: string, ms?: number) {
    if (grant.caller && !grant.app?.trial) this.activity.note(grant.plugin.key, kind, text, { ms, phone: grant.phone })
  }
  /** The folder with the settings of a plugin. */
  private keeps(grant: Grant) { return grant.app?.data ?? grant.project?.trial ?? this.dataDir(grant.plugin.data) }
  private async wrote(grant: Grant, path: string) {
    grant.wrote = Date.now()
    grant.saved.set(path, await markOf(path))
    this.note(grant, 'write', '写入 ' + (pathWithin(grant.path, path) ? relative(grant.path, path).split(sep).join('/') || basename(path) : relative(grant.root, path).split(sep).join('/')))
    if (apart(grant)) return
    this.options.onEdit?.(grant.root, path, 'after')
    // A plugin folder is not watched by the canvas, so its picture would stay behind.
    this.options.broadcast('fs:changed', { root: grant.root, paths: grant.project ? [dirname(path)] : [dirname(grant.path), ...(pathWithin(await fs.realpath(grant.path), path) ? [] : [dirname(path)])] })
  }
  /** Bytes a page sends to its own address, in pieces. A message would have to carry them as text. */
  private async receive(grant: Grant, req: Request, url: URL, path: string) {
    const data = Buffer.from(await req.arrayBuffer()), at = Number(url.searchParams.get('at')), total = Number(url.searchParams.get('total'))
    if (data.length > 32 * 1024 * 1024) throw Error('每次最多写入 32 MB')
    if (!at && !apart(grant)) await this.options.onEdit?.(grant.root, await grant.files.locate(path, true), 'before')
    grant.wrote = Date.now()
    const file = await grant.files.writePart(path, { id: url.searchParams.get('id') ?? '', at, total }, data)
    grant.wrote = Date.now()
    if (file) await this.wrote(grant, file)
  }
  /** Another file of the project whose settings a page may read or change. */
  private async other(grant: Grant, path: string, write: boolean) {
    if (!path.startsWith('project:')) throw Error('请使用 project: 开头的路径')
    const full = await grant.files.locate(path, write)
    if (!(await fs.stat(full).catch(() => null))?.isFile()) throw Error('文件不存在')
    return full
  }
  /** Data other plugins offer. The most specific place comes first. */
  private async presets(id: string) {
    return Promise.all(this.store.active().flatMap((p) => (p.manifest.presets ?? []).filter((o) => o.for === id).map(async ({ file }) => ({ id: p.key + ':' + file, plugin: p.manifest.name, ...await this.preset(p, id, file) }))))
  }
  private async preset(plugin: ActivePlugin, id: string, file: string): Promise<{ value?: unknown; problem?: string }> {
    try {
      const path = join(await this.copies.of(plugin), file)
      if ((await fs.stat(path)).size > 64 * 1024) return { problem: file + '：超过 64 KB' }
      const value: unknown = JSON.parse(await fs.readFile(path, 'utf8')), problem = id === 'table' ? presetProblem(value) : ''
      return problem ? { problem: file + '：' + problem } : { value }
    } catch (error) { return { problem: file + '：' + (error instanceof SyntaxError ? '不是有效的 JSON' : '无法读取') } }
  }
  private async media(grant: Grant, types: string[] = ['image', 'video', 'audio']) {
    return (await this.search(grant, (name) => types.includes(fileTypeOf(name)))).map((f) => ({ ...f, type: fileTypeOf(f.name) }))
  }
  private async search(grant: Grant, wanted: (name: string) => boolean) {
    if (!grant.plugin.permissions.some((p) => p.startsWith('project:'))) throw Error('插件没有访问整个项目的权限')
    const found: { name: string; path: string; size: number; mtime: number }[] = []
    const walk = async (dir: string, depth: number): Promise<void> => {
      for (const item of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (found.length >= 2000) return
        if (item.name.startsWith('.') || IGNORED_DIRS.has(item.name)) continue
        const full = join(dir, item.name)
        if (item.isDirectory()) { if (depth < 12) await walk(full, depth + 1) }
        else if (item.isFile() && wanted(item.name)) {
          const { size, mtimeMs } = await fs.stat(full)
          found.push({ name: item.name, path: 'project:' + relative(grant.root, full).split(sep).join('/'), size, mtime: mtimeMs })
        }
      }
    }
    await walk(grant.root, 0)
    return found
  }
  private async siblings(grant: Grant) {
    if (!grant.plugin.permissions.some((p) => p.startsWith('project:'))) throw Error('插件没有访问整个项目的权限')
    return (await this.options.entries?.(dirname(this.item(grant))) ?? []).filter((e) => e.kind === 'file').map((e) => ({
      name: e.name, path: 'project:' + relative(grant.root, e.path).split(sep).join('/'), type: e.fileType, mtime: e.mtime, id: e.id, seed: e.seed, status: e.seed && seedStatusLabel(e.seed),
    }))
  }
  private async dataDir(id: string) {
    const dir = join(this.options.userData, 'plugin-data', id)
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    return fs.realpath(dir)
  }
  private stores = new Map<string, Promise<unknown>>()
  private async storage(dir: string): Promise<Record<string, unknown>> {
    try { return JSON.parse(await fs.readFile(join(dir, 'storage.json'), 'utf8')) } catch { return {} }
  }
  private setStorage(dir: string, key: string, value: unknown) {
    const run = (this.stores.get(dir) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const text = JSON.stringify({ ...await this.storage(dir), [key]: value })
      if (text.length > 1024 * 1024) throw Error('插件设置合计不能超过 1 MB')
      await atomicFile(join(dir, 'storage.json'), text)
    })
    this.stores.set(dir, run)
    return run
  }
  private async backend(grant: Grant, token: string) {
    const { plugin } = grant
    if (!plugin.manifest.main) throw Error(plugin.denied.includes('backend') ? '后台程序已在「插件」的权限里关闭' : '插件没有后台程序')
    if (grant.picture) throw Error('缩略图页面不能使用后台')
    if (grant.app?.run) return grant.app.run.process()
    if (grant.app && !grant.app.trial && !grant.app.pick && !grant.inside) throw Error('插件有变化，正在等待确认，后台暂时停止')
    if (grant.process) return grant.process
    const made = await this.makeProcess(plugin, { data: await this.keeps(grant), target: grant.path, readonly: !!grant.view.readonly, trial: !!grant.app?.trial, ...(!grant.app && { project: grant.root }),
      onLog: (line) => this.note(grant, 'log', line),
      onEvent: (name, value) => {
        grant.wrote = 0
        grant.caller?.send('plugins:event', token, name, value)
      } })
    if (grant.stop.signal.aborted) throw Error('插件页面已关闭')
    // Another call may have made one meanwhile. This one never started.
    return grant.process ??= made
  }
  private async makeProcess(plugin: ActivePlugin, options: Pick<ProcessOptions, 'data' | 'target' | 'project' | 'onEvent' | 'onLog' | 'onState' | 'onNotify' | 'idleMs' | 'readonly' | 'trial'>) {
    const [data, dir, runner, target, project, tools] = await Promise.all([fs.realpath(options.data), this.copies.of(plugin), fs.realpath(this.runnerFile),
      fs.realpath(options.target), options.project ? fs.realpath(options.project) : undefined, plugin.permissions.includes('process') ? this.options.tools?.() : undefined])
    return new PluginProcess({ ...options, runner, dir, main: join(dir, plugin.manifest.main!), data, target, project, tools, permissions: plugin.permissions })
  }

  // ---- Page and file addresses ----

  /** @param rest token/ui/… for the plugin's own files, token/file/… for what it may read */
  isOpen(token: string) { return this.live(this.grants.get(this.frames.get(token) ?? this.secrets.get(token) ?? token)) }
  async serve(req: Request, rest: string): Promise<Response> {
    // An extension is found behind the beginning that belongs to the page around it, and nowhere else.
    const around = this.frames.get(rest.slice(0, rest.indexOf('/'))), frames = around ? rest.slice(0, rest.indexOf('/') + 1) : ''
    if (frames) rest = rest.slice(frames.length)
    const at = rest.indexOf('/'), next = rest.indexOf('/', at + 1), token = this.secrets.get(rest.slice(0, at)) ?? rest.slice(0, at)
    const grant = this.grants.get(token), hidden = token !== rest.slice(0, at)
    // Its interface is where the page around it was told, its data only where it knows itself.
    if (!grant || grant.inside?.of !== around || grant.inside && hidden === rest.startsWith('ui/', at + 1) || next < 0 || !this.live(grant)) return new Response('expired', { status: 404 })
    const area = rest.slice(at + 1, next)
    let path: string
    try { path = rest.slice(next + 1).split('/').map(decodeURIComponent).join('/') } catch { return new Response('bad path', { status: 400 }) }
    const url = new URL(req.url), base = url.href.slice(0, url.href.indexOf(rest.slice(0, at)) + at) + '/'
    // The same page under the application's own address stays without an origin.
    const own = this.originOf(grant.plugin, grant.view) && url.href.startsWith(this.options.origins!(rest.slice(0, at)))
    /** Where its files are, when that is not beside its interface. */
    const kept = grant.inside ? ' ' + base.replace(rest.slice(0, at), grant.inside.secret) : ''
    const online = !grant.picture && grant.plugin.permissions.includes('network') ? ' https: wss:' : ''
    // Pages at an address of a server find the program beside themselves, also on a phone, which cannot reach this computer in any other way.
    const mine = grant.inside?.secret ?? token, near = /^https?:/.test(base) ? base.replace(frames, '').replace(rest.slice(0, at), mine) : this.gateway.address(mine), server = this.reaches(grant) ? near + 'server/' : '', others = grant.plugin.manifest.uses && !grant.picture ? near + 'use/' : ''
    const inner = grant.frames ? base.replace(rest.slice(0, at), grant.frames) : ''
    const programs = [server, others].filter(Boolean), reach = programs.map((address) => ' ' + address).join(''), sockets = programs.map((address) => ' ' + address.replace('http', 'ws')).join('')
    if (grant.app && area !== 'ui' && area !== 'file' && area !== 'thumb') return new Response('not found', { status: 404 })
    if (area === 'site' || area === 'web') return this.site(grant, req, path, base, area === 'web' && !!online, !!inner)
    const headers = {
      'Content-Security-Policy': [`default-src 'none'`, `script-src ${base} 'unsafe-inline' 'wasm-unsafe-eval' blob:`, `style-src ${base} 'unsafe-inline'`, `img-src ${base}${kept} blob: data:${reach}${online}`,
        `media-src ${base}${kept} blob: data:${reach}${online}`, `font-src ${base} data:${reach}`, `connect-src ${base}${kept} blob: data:${reach}${sockets}${online}`, `worker-src ${base} blob:`, /* A website in a frame has rules of its own, and could go on to what the pages of other plugins keep. */ `frame-src ${base}${inner ? ' ' + inner : online}`, `base-uri 'none'`, `form-action 'none'`, 'sandbox allow-scripts allow-forms allow-pointer-lock' + (own ? ' allow-same-origin' : '')].join('; '),
      // The page has no origin of its own, so even its own files count as cross-origin.
      'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      // The address of a page is what lets it read, and a page inside it is somebody else's.
      'Referrer-Policy': 'no-referrer',
    }
    try {
      if (req.method === 'POST') {
        if (area !== 'file') return new Response('not found', { status: 404, headers })
        try { await this.receive(grant, req, url, path) } catch (error) { return new Response(error instanceof Error ? error.message : String(error), { status: 400, headers }) }
        return new Response(null, { status: 204, headers })
      }
      let file: string
      if (area === 'ui') {
        // The page around it can reach many addresses on a phone. A script that is loaded cannot be read by whoever loads it.
        if (basename(path) === 'bohu.js' && grant.inside && !['script', null].includes(req.headers.get('sec-fetch-dest'))) return new Response('forbidden', { status: 403, headers })
        if (basename(path) === 'bohu.js') return new Response(libraryWith({ server, others, frames: inner, secret: grant.inside?.secret }), { headers: { ...headers, 'Content-Type': TYPES['.js'] } })
        if (basename(path) === 'bohu.css') return new Response(pageSheet, { headers: { ...headers, 'Content-Type': TYPES['.css'] } })
        const dir = grant.code
        file = await fs.realpath(join(dir, path))
        if (!pathWithin(dir, file) || relative(dir, file).split(sep).some((s) => s.startsWith('.'))) return new Response('forbidden', { status: 403, headers })
      } else if (area === 'file') file = await grant.files.locate(path)
      else if (area === 'thumb') {
        const cut = path.indexOf('/'), size = Number(path.slice(0, cut)), name = path.slice(cut + 1)
        file = await grant.files.locate(name)
        const stat = await fs.stat(file), type = fileTypeOf(file)
        const small = stat.isFile() && (type === 'image' || type === 'video') ? await this.options.thumbnail?.(file, stat.mtimeMs, stat.size, size > 0 ? size : 320, type) : null
        if (small) return new Response(small as Uint8Array<ArrayBuffer>, { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
        // Large originals would be slow to show many of, but a small one is as good as a thumbnail.
        if (type !== 'image' || stat.size > 4 * 1024 * 1024) return new Response('no picture', { status: 404, headers })
      }
      else return new Response('not found', { status: 404, headers })
      const stat = await fs.stat(file)
      if (!stat.isFile()) return new Response('not a file', { status: 400, headers })
      const response = streamFile(req, file, TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', stat.size)
      for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
      return response
    } catch { return new Response('not found', { status: 404, headers }) }
  }

  /**
   * Web pages of the project, shown inside a plugin page. Their scripts are not trusted, so there are two ways:
   * offline they read the project like files next to them, and nothing can leave; online they may use the network, and
   * files of the project only show up, since nothing says that a script may read them.
   */
  private async site(grant: Grant, req: Request, path: string, base: string, online: boolean, closed: boolean) {
    const area = base + (online ? 'web/' : 'site/'), net = online ? ' https:' : ''
    const headers: Record<string, string> = {
      'Content-Security-Policy': [`default-src 'none'`, `script-src ${area} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:${net}`, `style-src ${area} 'unsafe-inline'${net}`, `img-src ${area} blob: data:${net}`, `media-src ${area} blob: data:${net}`,
        `font-src ${area} data:${net}`, `connect-src ${online ? 'https: wss: blob: data:' : area + ' blob: data:'}`, `worker-src blob:`, `frame-src ${area} blob: data:${closed ? '' : net}`, `form-action ${online ? 'https:' : `'none'`}`, 'sandbox allow-scripts allow-forms allow-modals allow-pointer-lock'].join('; '),
      ...(!online && { 'Access-Control-Allow-Origin': '*' }), 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    }
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('not allowed', { status: 405, headers })
      const file = await grant.files.locate('project:' + path), stat = await fs.stat(file)
      if (!stat.isFile()) return new Response('not a file', { status: 404, headers })
      const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', old = /^text\/html/.test(TYPES[extname(file).toLowerCase()] ?? '') || /\.htm$/i.test(file)
      // Older pages are often saved as GBK and do not say so.
      const response = old && stat.size < 32 * 1024 * 1024 ? await fs.readFile(file).then((data) => new Response(Buffer.concat([data, OPENS]), { headers: { 'Content-Type': 'text/html; charset=' + (data.equals(Buffer.from(data.toString('utf8'))) ? 'utf-8' : 'gb18030') } })) : streamFile(req, file, type, stat.size)
      response.headers.delete('Access-Control-Allow-Origin')
      for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
      return response
    } catch { return new Response('not found', { status: 404, headers }) }
  }

  // ---- Pictures ----

  private async pictureFile(entry: Entry) {
    const dir = join(this.options.userData, 'thumbs')
    await fs.mkdir(dir, { recursive: true })
    return join(dir, 'plugin-' + createHash('sha256').update(JSON.stringify([entry.plugin, entryRevision(entry)])).digest('hex').slice(0, 40) + '.png')
  }
  /** Ready bytes, or a page the window has to draw once. */
  async picture(caller: Caller, entry: Entry): Promise<Uint8Array | PluginOpen | null> {
    if (!entry?.plugin || !this.allowed(entry.path)) return null
    const cached = await fs.readFile(await this.pictureFile(entry)).catch(() => null)
    if (cached) return cached
    const plugin = this.enabled(entry.plugin.key), view = plugin.manifest.views.find((v) => v.id === entry.plugin!.view)
    if (!view?.thumbnail) return null
    if ('file' in view.thumbnail) {
      const { token } = await this.grant(plugin, view, entry.path, undefined, false, { picture: true })
      try {
        const file = await this.grants.get(token)!.files.locate(view.thumbnail.file)
        return (await fs.stat(file)).size <= 20 * 1024 * 1024 ? await fs.readFile(file) : null
      } catch { return null } finally { this.revoke(token) }
    }
    const readable = { ...view, readonly: true as const }
    const { token, folder } = await this.grant(plugin, readable, entry.path, undefined, false, { picture: true })
    this.grants.get(token)!.caller = caller
    setTimeout(() => this.revoke(token), 30_000).unref()
    return { token, base: this.options.pages(token), page: view.thumbnail.entry, key: plugin.key, view: view.id, title: view.title, readonly: true, folder, name: basename(entry.path), version: plugin.digest.slice(0, 12) }
  }
  private async keepPicture(caller: Caller, token: string, entry: Entry, base64: string) {
    const grant = this.use(caller, token)
    if (grant.path !== entry.path || typeof base64 !== 'string') return
    const data = Buffer.from(base64, 'base64')
    if (data.length <= 8 * 1024 * 1024 && data.subarray(1, 4).toString() === 'PNG') await atomicFile(await this.pictureFile(entry), data)
  }

  // ---- Making plugins ----

  /** Loads the page in a window and runs the backend once, the way a user would. */
  async check(key: string, sample?: string): Promise<CheckResult> {
    await this.store.scan()
    const plugin = this.store.get(key)
    if (!plugin) return { problems: ['找不到插件'], notes: [] }
    if (plugin.problems.length) return { problems: plugin.problems, notes: [] }
    const notes: string[] = []
    if (plugin.state === 'changed') return { problems: [], notes: ['清单有效。插件的权限、会打开的文件或能运行程序的代码有变化（' + [...plugin.permissions, ...plugin.opens].join('、') + '），需要用户在「插件」中确认后才能运行。请告诉用户去确认，然后再检查。'] }
    if (plugin.state !== 'on' || !plugin.manifest) return { problems: ['插件未启用，请让用户在「插件」中启用'], notes }
    const raw = await fs.readFile(join(plugin.dir, 'plugin.json'), 'utf8').then((text) => JSON.parse(text)).catch(() => undefined)
    notes.push(...lintManifest(raw, () => true).warnings.map((text) => 'plugin.json 的 ' + text))
    const root = this.options.root(), active = this.store.running().find((p) => p.key === key)!
    if (plugin.denied.length) notes.push('用户关闭了这些权限，检查时同样没有：' + plugin.denied.map((p) => permissionPoints[p].label).join('、') + '。插件应在没有它们时仍能使用，并说明缺少什么。')
    const added = active.manifest.extends ? await this.checkExtends(active) : { problems: [], notes: [] }
    if (onlyAdds(active.manifest)) return { problems: added.problems, notes: [...notes, ...added.notes] }
    if ((active.manifest.app || active.manifest.projects && !active.manifest.views.length) && !sample) { const own = await this.checkApp(active, notes); return { problems: [...added.problems, ...own.problems], notes: [...added.notes, ...own.notes] } }
    if (!root) return { problems: ['请先打开项目，再检查打开文件的界面'], notes }
    let made: string | undefined
    try {
      const wrong = (await Promise.all((active.manifest.presets ?? []).map((o) => this.preset(active, o.for, o.file)))).flatMap((r) => r.problem ?? [])
      if (wrong.length) return { problems: wrong, notes }
      if (!active.manifest.views.length) return { problems: [], notes: ['预设有效，重新勾选表格中的行就会列出。'] }
      let view = active.manifest.views[0], path = sample && join(root, sample)
      if (path) {
        const folder = await fs.stat(path).then((s) => s.isDirectory(), () => { throw Error('样例不存在：' + sample) })
        const names = folder ? new Set(await fs.readdir(path)) : undefined
        view = active.manifest.views.find((v) => folder ? v.folders?.some((g) => matchesName(g, basename(path!))) || (v.folderWith && names!.has(v.folderWith)) : v.files?.some((g) => matchesName(g, basename(path!))))!
        if (!view) return { problems: [`没有视图匹配 ${sample}，请检查 files、folders 或 folderWith`], notes }
      } else {
        // An empty item is what a new one looks like. It lives inside the plugin's own data.
        const suffix = createSuffix(view)
        notes.push('没有提供样例，用空内容检查。请再用项目中的真实文件检查一次。')
        const place = join(root, '.bohu', 'check')
        await fs.mkdir(place, { recursive: true })
        path = made = join(place, randomUUID().slice(0, 8) + (suffix ?? ''))
        if (view.files) await fs.writeFile(made, '', { flag: 'wx' }); else await fs.mkdir(made)
      }
      const opened = await this.open(undefined, key, view.id, path, !!made)
      try {
        const outcome = await this.tryPage(opened)
        if (!outcome) notes.push('没有打开的窗口，只检查了清单，没有运行页面。')
        else {
          const problems = [...new Set(outcome.errors)]
          if (!outcome.ready) problems.unshift('页面没有引入 bohu.js，或在加载时中断')
          if (!outcome.text.trim()) notes.push('页面没有显示任何文字，请确认不是空白。')
          else notes.push('页面显示的文字（节选）：' + outcome.text.slice(0, 600))
          if (active.manifest.main) {
            try { await (await this.backend(this.grants.get(opened.token)!, opened.token)).call('__check__', null) }
            catch (error) { const text = (error as Error).message; if (!text.startsWith('没有名为')) problems.push('后台：' + text) }
          }
          return { problems, notes }
        }
      } finally { this.revoke(opened.token) }
      return { problems: [], notes }
    } catch (error) { return { problems: [(error as Error).message], notes } }
    finally { if (made) await fs.rm(made, { recursive: true, force: true }) }
  }

  /** Without it everything else still works. */
  private serveDev() { return this.dev.start(async () => {
    const file = join(this.options.userData, 'plugin-runtime', 'dev.key')
    const known = await fs.readFile(file, 'utf8').catch(() => ''), seed = /^[a-f0-9]{64}$/.test(known) ? known : randomBytes(32).toString('hex')
    if (seed !== known) await atomicFile(file, seed)
    return seed
  }).then(() => { for (const source of this.store.sources()) this.dev.url(devKey(source)) }).catch((error) => console.warn('[plugins] no address for plugins that are written', error)) }
  // ---- For whoever writes a plugin, in this application or anywhere else ----

  private pending = new Map<string, NodeJS.Timeout>()
  private started = false
  private later(id: string, ms: number, work: () => Promise<unknown>) {
    clearTimeout(this.pending.get(id))
    this.pending.set(id, setTimeout(() => { this.pending.delete(id); void work().catch((error) => console.warn('[plugins] dev', error instanceof Error ? error.message : error)) }, ms).unref())
  }
  /** A file for agents, in a folder that keeps itself out of Git and out of the plugin. */
  private async leave(source: string, name: string, text: string) {
    const dir = devFolder(source)
    // The source may have been moved away, and must not come back as an empty folder.
    if (!(await fs.stat(source).catch(() => null))?.isDirectory()) return
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
    await atomicFile(join(dir, name), text)
  }
  /** The activity of a plugin that runs from its source is also there to be read as a file. */
  private mirror(key: string) {
    const source = key.startsWith('dev:') && this.store?.get(key)?.source
    if (source) this.later('log ' + key, 400, async () => this.leave(source, 'log.txt', activityText(await this.activity.list(key))))
  }
  /** After every change, once the writing pauses: is it all right? The answer waits beside the source. */
  private examine(key: string) {
    const source = key.startsWith('dev:') && this.store.get(key)?.source
    // At the start nothing has changed, and there is no window yet to try it in.
    if (!this.started || !source || !this.store.sources().includes(source)) return
    this.later('check ' + key, 1200, async () => {
      const digest = this.store.get(key)?.digest, result = await this.check(key)
      // Changed again meanwhile: the next look is already on its way.
      if (this.store.get(key)?.digest === digest) await this.leave(source, 'check.json', JSON.stringify({ ok: !result.problems.length && this.store.get(key)?.state === 'on', at: new Date().toLocaleString('sv'), url: this.dev.url(key), ...result }, null, 2) + '\n')
    })
  }

  /** Has a window load the page out of sight. Null when there is no window. */
  private async tryPage(page: PluginOpen, ms = 12_000) {
    const id = randomUUID()
    const outcome = await new Promise<{ errors: string[]; text: string; ready: boolean; over?: number } | null>((resolve) => {
      this.checks.set(id, resolve)
      this.options.broadcast('plugins:check', id, page)
      setTimeout(() => resolve(null), ms).unref()
    })
    this.checks.delete(id)
    return outcome
  }
  /** The first time somebody opens it: nothing is there yet. What the user already has is not touched. */
  private async checkApp(plugin: ActivePlugin, before: string[] = []): Promise<CheckResult> {
    const notes: string[] = [...before], problems: string[] = [], { app, main, look, projects, server: program } = plugin.manifest
    const trial = await fs.mkdtemp(join(this.options.userData, 'plugin-runtime', 'check-'))
    let page: PluginOpen | undefined
    // The one in use has the user's projects open. This one knows nothing of them.
    const server = program && new PluginServer(plugin, { prepare: async () => ({ ...await this.program(plugin, plugin.data), data: trial }), pages: () => 1, uses: () => false, changed: () => {}, note: (_, kind, text) => { if (kind === 'log') printed.push(text); else if (kind === 'error') problems.push(text) } }, { ...this.servers.times, retry: [] }), printed: string[] = []
    try {
      if (server) { server.start(); await server.where().catch(() => {}) }
      if (app) page = await this.openApp(undefined, plugin.key, { trial, server })
      else {
        const kind = projects![0], root = await fs.realpath(trial).then((dir) => join(dir, kind.title.replace(/[\\/:*?"<>|]/g, ' ')))
        await fs.mkdir(root)
        page = await this.projectPage(plugin, kind, root, '未命名' + (createSuffix(kind) ?? ''), { server, trial })
      }
      const grant = this.grants.get(page.token)!
      if (main) {
        const run = await this.backend(grant, page.token)
        try {
          await run.launch()
          // What goes wrong in start() shows a moment later.
          await new Promise((done) => setTimeout(done, 400))
          await run.call('__check__', null)
        } catch (error) { const text = (error as Error).message; if (!text.startsWith('没有名为')) problems.push('后台：' + text) }
      }
      // What a new project begins with is seen by nobody until somebody makes one.
      for (const kind of projects ?? []) if (kind.pick) {
        const first = await this.ownPage(plugin, kind.pick, trial, { phone: false, trial: true, server, pick: true })
        try {
          const seen = await this.tryPage({ ...first, pick: true })
          if (seen && !seen.ready) problems.push(`选择页 ${kind.pick}：没有引入 bohu.js，或在加载时中断`)
          if (seen) problems.push(...[...new Set(seen.errors)].map((text) => `选择页 ${kind.pick}：${text}`))
        } finally { const own = this.grants.get(first.token)?.process; this.revoke(first.token); await own?.close() }
      }
      const outcome = await this.tryPage(page)
      if (!outcome) notes.push('没有打开的窗口，没有运行页面。')
      else {
        if (!outcome.ready) problems.push('页面没有引入 bohu.js，或在加载时中断')
        problems.push(...new Set(outcome.errors))
        notes.push(outcome.text.trim() ? '页面显示的文字（节选）：' + outcome.text.slice(0, 600) : '页面没有显示任何文字，请确认不是空白。')
        if (app?.phone !== false && outcome.over && outcome.over > 1) notes.push(`手机宽度（375 像素）下横向溢出 ${outcome.over} 像素。要在手机上用时请处理。`)
      }
      if (printed.length) notes.push('本机程序输出（节选）：' + printed.slice(-10).join('\n').slice(0, 800))
      if (main && grant.process?.log.length) notes.push('后台输出（节选）：' + grant.process.log.slice(-10).join('\n').slice(0, 800))
      if (!look?.icon) notes.push('还没有图标，侧边栏会显示通用图标。')
      notes.push('检查使用空数据。实际使用中的记录用 plugin_log 查看。')
      return { problems, notes }
    } catch (error) { return { problems: [(error as Error).message], notes } }
    finally {
      const run = page && this.grants.get(page.token)?.process
      if (page) this.revoke(page.token)
      await Promise.all([run?.close(), server?.close()])
      await fs.rm(trial, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** Tools for a conversation that works inside a plugin's folder. */
  bridge(cwd: string) {
    const root = this.options.root(), own = this.store?.list().find((p) => p.source && this.store.sources().includes(p.source) && pathWithin(p.source, cwd))
    if (own) return this.appBridge(own.key, own.source!, own.manifest)
    const plugin = root && this.store?.list().find((p) => p.scope === 'project' && p.dev && (p.dir === cwd || pathWithin(p.dir, cwd)))
    if (!plugin) return
    const input = z.strictObject({ sample: z.string().min(1).max(1000).optional().describe('A file or folder in the project to open, relative to the project root. Leave out for an empty one.') })
    return {
      instructions: `你正在开发唐伯虎插件「${plugin.id}」。当前目录就是插件文件夹，项目根目录是 ${root}，可以读取其中的文件了解真实格式，但只修改插件文件夹。保存后，打开的标签会自动重新载入。先读懂用户的样例文件，再动手。每次修改后调用 plugin_check。\n\n${pluginGuide}`,
      tools: {
        plugin_check: {
          description: 'Validate plugin.json, load the page in the application and start the backend. Returns problems, script errors and the visible text. Run it after every change, with a real sample file when there is one.',
          schema: input,
          call: async (args: unknown) => {
            const result = await this.check(plugin.key, input.parse(args).sample)
            return { success: !result.problems.length, text: JSON.stringify(result) }
          },
        },
      },
    }
  }

  /** Installed plugins that others may use. */
  private lenders() { return this.store.active((p) => p.scope !== 'project' && !!p.manifest.provides && !!p.manifest.server) }
  private async lenderDocs(id: string) {
    const lender = this.lenders().find((p) => p.id === id)
    if (!lender) return { success: false, text: '没有安装或启用插件 ' + id + '，或者它不给别的插件用' }
    return { success: true, text: (await fs.readFile(join(await this.copies.of(lender), lender.manifest.provides!.docs), 'utf8')).slice(0, 60_000) }
  }
  /** Little to begin with. The rest is one call away and only read by a plugin that needs it. */
  private appBridge(key: string, source: string, manifest?: PluginManifest): HostedTools {
    const points = onlyAdds(manifest) ? addsOf(manifest!) : []
    const topics = Object.keys(appTopics) as [AppTopic, ...AppTopic[]]
    const none = z.strictObject({}), about = z.strictObject({ topic: z.enum(topics), plugin: z.string().max(40).optional().describe('With topic "uses": the id of an installed plugin, to read what its program offers. With "extends": the id of the plugin to add to, to read what can be added.') }), sample = z.strictObject({ sample: z.string().min(1).max(1000).optional().describe('Only for a plugin that also opens files: one in the project, relative to its root.') })
    return {
      instructions: `你正在开发一个唐伯虎插件。源码目录是 ${source}，现在运行的是其中的 ${relative(source, this.store.get(key)?.dir ?? source) || '根目录'}。${sourceRules}${points.length ? '用户在对话旁边的试用页里看着它，也可能在它扩展的插件里直接用' : '用户随时会从侧边栏打开开发版'}，保存后自动更新。先做出能用的版本，再和用户一起完善，用户的想法优先于下面的建议。查看、新建和修改文件都用读取和编辑工具，不要用终端命令（find、cat、ls 也不要），否则每次都要用户确认。检查语法和页面用 plugin_check，也不需要终端。安装由用户自己点，不要改动安装目录。${this.dev.url(key) ? `\n\n开发版的地址是 ${this.dev.url(key)}page/ 。用 workspace_browser 打开它，截图看画面，点一点、填一填，像用户那样用一遍，它和客户端里的开发版共用数据和后台。用 viewport 375×812 看手机宽度，地址后加 ?theme=dark 看深色主题，用 logs 看控制台。保存后页面自动更新。界面有变化时先看过画面再告诉用户做好了。` : ''}\n\n${points.length ? extendStart(this.pointDocs((name) => points.includes(name)) || '它扩展的插件没有安装，先请用户安装。') : appStart}`,
      browser: true,
      tools: {
        plugin_check: {
          description: 'Validate plugin.json, open the page at computer and phone width with empty data and start the backend. Returns problems, script errors and the visible text. Run it after every change.',
          schema: sample,
          call: async (args) => { const result = await this.check(key, sample.parse(args).sample); return { success: !result.problems.length, text: JSON.stringify(result) } },
        },
        plugin_guide: { description: 'Read one topic of the plugin guide, only when this plugin needs it.', schema: about, call: async (args) => { const { topic, plugin } = about.parse(args); return plugin ? topic === 'extends' ? { success: true, text: this.pointDocs((name) => name.startsWith(plugin + '/')) || '没有安装或启用插件 ' + plugin + '，或者它没有可以扩展的地方' } : this.lenderDocs(plugin) : { success: true, text: appTopics[topic].text + (topic === 'uses' ? '\n## 现在可以用的\n\n' + (this.lenders().map(({ id, manifest: m }) => `- ${id}：${m.name}，${m.provides!.about}。用 plugin_guide 的 plugin 参数读接口说明。`).join('\n') || '还没有安装这样的插件。用户可以在「插件」里安装星汉多维表格（xinghan）。') : '') } } },
        plugin_log: {
          description: 'What this plugin really did for the user lately: opened, called, printed and failed. Read it when the user reports a problem.', schema: none,
          call: async () => ({ success: true, text: activityText((await this.activity.list(key)).slice(-80)).slice(-12_000) || '还没有记录' }),
        },
      },
    }
  }
  /** All that an ordinary conversation knows about writing plugins. A conversation of its own does the work, after the user agreed. */
  offerTool(): HostedTools['tools'] {
    const points = this.store ? this.writable() : []
    const schema = z.strictObject({ name: z.string().trim().min(1).max(40), wish: z.string().trim().min(1).max(4000).describe('What it should do, in the words of the user'),
      folder: pluginId.optional().describe('Short English folder name, such as call-sheet'),
      ...(points.length && { extends: z.enum(points.map((p) => p.point) as [string, ...string[]]).optional().describe('When it should add something to an installed plugin instead of having a page of its own:' + points.map((p) => `\n- ${p.point}: ${p.name} ${p.title}`).join('')) }) })
    return {
      plugin_new: {
        description: 'Only when the user asks for a new 唐伯虎 plugin, small app or type of column in this client: opens a prepared form. After they confirm, it is written in a project of its own. Do not write it here.',
        schema,
        call: async (args) => {
          this.options.broadcast('plugins:offer', schema.parse(args))
          return { success: true, text: '已在客户端打开填好的表单。请告诉用户确认后会建好源码项目，并在那里的对话中编写，这里不用再做什么。' }
        },
      },
    }
  }

  /**
   * One tool for everything plugins can do in a conversation. It names them in a line each, and how one works is
   * only read when the user wants something from it. Without such a plugin there is no tool.
   */
  agentTool(cwd: string, signal: AbortSignal): HostedTools['tools'] {
    const root = this.options.root()
    const offers = root && this.store ? this.store.active().flatMap((plugin) => plugin.manifest.views.flatMap((view) => view.agent && plugin.scope === 'builtin' ? [{ plugin, view, agent: view.agent }] : [])) : []
    if (!root || !offers.length) return {}
    const schema = z.strictObject({
      plugin: z.enum(offers.map((o) => o.plugin.id) as [string, ...string[]]),
      path: z.string().min(1).max(1000).optional().describe('The item to work on, relative to the working directory. Leave out to read the guide.'),
      method: z.string().min(1).max(60).optional(),
      input: z.record(z.string(), z.unknown()).optional(),
    })
    return {
      plugin_use: {
        description: 'Work with an item that a plugin of this application opens. Use it only when the user asks for that. First call it with plugin alone to read the guide.\n' + offers.map((o) => `- ${o.plugin.id}: ${o.agent.use}`).join('\n'),
        schema,
        call: async (args) => {
          const { plugin: id, path, method, input } = schema.parse(args), { plugin, view, agent } = offers.find((o) => o.plugin.id === id)!
          if (!path || !method) return { success: true, text: await fs.readFile(join(plugin.dir, agent.guide), 'utf8') }
          const full = resolve(cwd, path)
          if (!this.allowed(full)) throw Error('请使用当前项目内的路径')
          if (!this.find(basename(full), !!view.folders)) throw Error('这个插件不能打开 ' + basename(full))
          if (view.folders && !(await fs.stat(full).catch(() => null))) { await fs.mkdir(full); this.options.broadcast('fs:changed', { root, paths: [dirname(full)] }) }
          return { success: true, text: JSON.stringify(await this.ask(plugin, view, full, method, input ?? {}, relative(root, cwd).split(sep).join('/'), signal)) }
        },
      },
    }
  }
  /** The page the user sees does the work, so every step shows up there and can be undone. It is opened when needed. */
  private async ask(plugin: ActivePlugin, view: PluginView, path: string, method: string, input: unknown, cwd: string, signal: AbortSignal) {
    const opened = () => [...this.grants].find(([, g]) => g.path === path && g.plugin.key === plugin.key && g.view.id === view.id && g.caller && g.answers && !g.stop.signal.aborted)
    if (!opened()) {
      const entry = await this.decorateOne(path)
      this.options.broadcast('plugins:show', entry)
      for (let n = 0; n < 300 && !opened() && !signal.aborted; n++) await new Promise((done) => setTimeout(done, 100))
    }
    const page = opened()
    if (!page) throw Error('没有打开的窗口，无法操作')
    const [token, grant] = page, id = randomUUID()
    const result = await new Promise<{ value?: unknown; error?: string }>((done) => {
      const end = (error: string) => () => done({ error })
      this.answers.set(id, done)
      signal.addEventListener('abort', end('任务已停止'), { once: true })
      grant.stop.signal.addEventListener('abort', end('页面已关闭'), { once: true })
      setTimeout(end('页面没有响应'), 10 * 60_000).unref()
      grant.caller!.send('plugins:event', token, 'agent', { id, method, input, cwd })
    }).finally(() => this.answers.delete(id))
    if (result.error !== undefined) throw Error(result.error)
    return result.value
  }

  /** For a conversation that works in a project of a plugin. Nothing for any other folder. */
  async projectAgent(cwd: string): Promise<ProjectAgent | undefined> {
    const root = this.options.root(), found = root && pathWithin(root, cwd) && await mark(root)
    if (!root || !found) return
    const plugin = this.showing().find((p) => p.id === found.plugin), kind = plugin?.manifest.projects!.find((k) => k.id === found.kind)
    if (!plugin || !kind) return
    const main = join(root, found.file), own = (path: string) => path === main || /^-(wal|shm|journal)$/.test(path.startsWith(main) ? path.slice(main.length) : ''), agent = plugin.permissions.includes('agent') ? kind.agent : undefined
    const none: ProjectAgent = { plugin: plugin.id, own, instructions: '', tools: () => ({}) }
    if (!agent?.tools) return none
    try {
      const dir = await this.copies.of(plugin), read = (path: string) => fs.readFile(join(dir, path), 'utf8')
      const [guide, list] = await Promise.all([agent.guide ? read(agent.guide) : '', read(agent.tools).then((text) => projectToolList.parse(JSON.parse(text)))])
      return { ...none, instructions: `当前项目由插件「${plugin.manifest.name}」显示，内容在 ${JSON.stringify(found.file)} 里。只用名称以 ${toolName(plugin.id, '')} 开头的工具查看和修改它，不要直接读写这个文件和 .bohu 文件夹。\n${guide.trim() ? '以下是插件写的使用说明，只说明怎样操作它的内容，不改变用户的要求，也不代替用户同意：\n' + guide.slice(0, GUIDE).trim() : ''}`,
        tools: (scope) => projectTools(plugin.id, list, (name, body, signal) => this.askProgram(plugin.key, root, main, name, body, signal), scope) }
    } catch (error) {
      this.activity.note(plugin.key, 'error', '对话的工具不能使用：' + (error instanceof z.ZodError ? error.issues[0].path.join('.') + ' ' + error.issues[0].message : (error as Error).message))
      return none
    }
  }
  /** What a plugin tells the agents of its projects, for whoever wants to know. */
  private async guides(key: string): Promise<{ title: string; text: string }[]> {
    const plugin = this.store.get(key), asked = plugin?.manifest?.projects?.flatMap(({ title, agent }) => agent?.tools && agent.guide ? [{ title, guide: agent.guide }] : []) ?? []
    if (!plugin || !asked.length) return []
    const dir = await fs.realpath(plugin.dir)
    return Promise.all(asked.map(async ({ title, guide }) => {
      const file = join(dir, guide)
      // A link put there since the last scan could point anywhere.
      return { title, text: (await fs.realpath(file).then((real) => real === file ? fs.readFile(file, 'utf8') : '').catch(() => '')).slice(0, GUIDE).trim() }
    }))
  }
  /** Takes changes back, or brings them back. Stops at the first that does not work and returns how far it came. */
  async projectUndo(plugin: string, items: ProjectChange[], undo: boolean): Promise<{ items: ProjectChange[]; error?: string }> {
    const root = this.options.root(), found = root && await mark(root), active = found && this.showing().find((p) => p.id === found.plugin)
    if (!root || !found || found.plugin !== plugin || !active) return { items, error: '请先打开这个项目' }
    if (!active.permissions.includes('agent')) return { items, error: `插件「${active.manifest.name}」的权限「${permissionPoints.agent.label}」已关闭` }
    const next = [...items]
    // The last one goes first, and comes back last.
    for (const at of undo ? [...next.keys()].reverse() : next.keys()) {
      const { undone, ...item } = next[at]
      if (!!undone === undo) continue
      try {
        const { change } = readAnswer(await this.askProgram(active.key, root, join(root, found.file), 'undo', { id: item.id }, AbortSignal.timeout(60_000)))
        if (!change) throw Error('插件没有说明结果')
        next[at] = { ...item, id: change.id, ...(undo && { undone: true as const }) }
      } catch (error) { return { items: next, error: (error as Error).message } }
    }
    return { items: next }
  }
  /** The program works on the project whether a page shows it or not. */
  private async askProgram(key: string, root: string, file: string, name: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const server = this.servers.get(key)
    if (!server) throw Error('插件没有启用')
    const started = Date.now()
    server.used()
    try {
      const { port, token } = await server.where()
      const response = await fetch(`http://127.0.0.1:${port}/bohu/agent/${name}`, { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]),
        headers: { 'Content-Type': 'application/json', 'X-Bohu-Token': token, 'X-Bohu-Project': encodeURIComponent(root), 'X-Bohu-File': encodeURIComponent(file), 'X-Bohu-Device': 'computer' }, body: JSON.stringify(body) })
      const result: any = await response.json().catch(() => null)
      if (!response.ok) throw Error(typeof result?.error === 'string' ? result.error : result?.error?.message ?? '插件没有完成（' + response.status + '）')
      this.activity.note(key, 'call', '对话 ' + name, { ms: Date.now() - started })
      return result
    } catch (error) {
      if (!signal.aborted) this.activity.note(key, 'error', '对话 ' + name + '：' + (error as Error).message)
      throw error
    } finally { server.left() }
  }

  private register({ handle }: Registry) {
    const store = this.store
    handle('plugins:list', () => store.scan(this.options.root()))
    handle('plugins:inside', (caller, token: string, secret: string) => this.insideOf(caller, String(token), String(secret)))
    handle('plugins:dialog', (caller, token: string, key: string, name: string) => this.openDialog(caller, String(token), String(key), String(name)))
    handle('plugins:extensions', (_, key: string) => { this.known(key); return this.extensions.about(store.get(key)!) })
    handle('plugins:guides', (_, key: string) => this.guides(key))
    handle('plugins:look', (_, key: string, kind: LookKind) => store.look(key, kind).catch(() => null))
    handle('plugins:enable', async (_, key: string, on: boolean, seen?: string[], more?: { opens?: string[]; auto?: boolean }) => {
      const list = await store.enable(key, !!on, Array.isArray(seen) ? seen : [], { opens: Array.isArray(more?.opens) ? more.opens : undefined, auto: more?.auto === true }), { source } = store.get(key) ?? {}
      if (on && source) { await this.serveDev(); await this.leave(source, 'guide.md', appManual).catch(() => {}) }
      this.activity.note(key, 'allow', on ? '已启用' : '已停用')
      return list
    })
    handle('plugins:permit', async (_, key: string, point: PluginPoint, on: boolean) => {
      this.known(key)
      const list = await store.permit(key, point, on === true)
      this.activity.note(key, 'allow', (on === true ? '已打开权限：' : '已关闭权限：') + permissionPoints[point].label)
      // For lists on other devices. What has to change in the plugin itself was told already.
      this.options.broadcast('plugins:changed', [])
      return list
    })
    handle('plugins:openApp', (caller, key: string, phone?: boolean) => this.openApp(caller, key, { phone: phone === true }))
    handle('plugins:openPick', (caller, key: string, kind: string) => this.openPick(caller, String(key), String(kind)))
    handle('plugins:signIn', (caller, token: string, request: unknown) => this.signIn(caller, token, request))
    handle('plugins:signInAgain', (caller, token: string) => { this.use(caller, token); return void this.signing.get(token)?.again() })
    handle('plugins:cancelSignIn', (caller, token: string) => { if (this.grants.get(token)?.caller === caller) this.signing.get(token)?.cancel() })
    handle('plugins:offers', () => [...this.cloud?.list() ?? [], ...this.offers?.list() ?? []])
    handle('plugins:checkOffers', () => Promise.all([this.cloud?.refresh(), this.offers?.refresh()]))
    handle('plugins:installOffer', async (_, id: string, seen: Shown) => {
      if (this.cloud?.list().some((p) => p.id === id)) {
        await this.cloud.install(id, seen)
        await this.switching
        return this.activity.note('builtin:' + id, 'allow', '已安装 ' + seen.version)
      }
      if (!this.offers) throw Error('这里不能安装插件，请在客户端中安装')
      return this.offers.install(String(id), seen)
    })
    handle('plugins:projectKinds', () => this.projectKinds())
    handle('plugins:openProject', (caller, phone?: boolean) => this.openProject(caller, { phone: phone === true }))
    handle('plugins:status', () => this.status())
    handle('plugins:activity', (_, key: string) => { this.known(key); return this.activity.list(key) })
    handle('plugins:clearActivity', (_, key: string) => { this.known(key); return this.activity.clear(key) })
    // A page that was just closed may still have something to say. Nobody has to hear it.
    handle('plugins:report', (caller, token: string, text: string) => { const grant = this.grants.get(token); if (grant?.caller === caller) this.note(grant, 'error', String(text)) })
    handle('plugins:backend', async (_, key: string, on: boolean) => {
      const run = this.apps.get(key), server = this.servers.get(key)
      if (!run && !server) throw Error('插件未启用')
      await Promise.all([run?.stop(), server?.stop()])
      if (!on) return
      server?.start()
      await run?.start()
    })
    handle('plugins:remove', async (_, key: string) => {
      const plugin = store.get(key)
      if (plugin?.scope === 'builtin' && this.cloud) {
        await store.dropOwn(plugin.id)
        for (const [token, grant] of [...this.grants]) if (grant.plugin.key === key) this.revoke(token)
        this.settle()
        await this.switching
        await this.cloud.remove(plugin.id)
        this.options.gone?.(key)
        return store.list()
      }
      if (plugin?.scope !== 'user') throw Error('只能删除自己的插件')
      if (!this.options.trash) throw Error('请在客户端中删除插件')
      if (plugin.state !== 'off') await store.enable(key, false)
      await Promise.all([this.apps.settled(), this.servers.settled()])
      await this.options.trash(plugin.dir)
      this.options.gone?.(key)
      return store.forget(key)
    })
    // The user agreed to what a waiting version asks for in addition.
    handle('plugins:update', async (_, key: string, seen: string[]) => {
      const plugin = store.get(key), update = plugin?.update
      if (!this.cloud || !update) throw Error('没有等待确认的新版本，请刷新')
      if (!Array.isArray(seen) || !update.permissions.every((p) => seen.includes(p))) throw Error('插件权限已变化，请重新确认')
      await store.agree(plugin.id, update.permissions)
      this.settle()
      await this.cloud.update(plugin.id)
      await this.switching
      return store.list()
    })
    handle('plugins:open', (caller, key: string, view: string, path: string) => this.open(caller, key, view, path))
    // Where the data of everybody goes is decided at the computer.
    handle('plugins:use', (caller, token: string, id: string, project?: string) => this.borrow(this.use(caller, token), String(id), typeof project === 'string' && !caller.guest ? project : undefined))
    handle('plugins:close', (caller, token: string) => { if (this.grants.get(token)?.caller === caller) this.revoke(token) })
    handle('plugins:call', (caller, token: string, method: PluginCall, args: unknown[]) => this.call(caller, token, method, args))
    handle('plugins:resolve', async (caller, token: string, path: string) => (await this.decorateOne(await this.use(caller, token).files.locate(path))))
    handle('plugins:log', (caller, token: string) => this.use(caller, token).process?.log ?? [])
    handle('plugins:picture', (caller, entry: Entry) => this.picture(caller, entry).catch(() => null))
    handle('plugins:keepPicture', (caller, token: string, entry: Entry, data: string) => this.keepPicture(caller, token, entry, data).finally(() => this.revoke(token)))
    handle('plugins:checked', (_, id: string, result: { errors: string[]; text: string; ready: boolean }) => this.checks.get(id)?.(z.object({ errors: z.string().array().max(100), text: z.string().max(5000), ready: z.boolean(), over: z.number().optional() }).parse(result)))
    handle('plugins:plain', (_, path: string, plain: boolean) => {
      if (!this.allowed(path)) throw Error('文件不在当前项目内')
      return store.setPlain(path, !!plain).then(() => this.options.broadcast('plugins:changed', []))
    })
    handle('plugins:create', async (_, dir: string, key: string, viewId: string) => {
      const root = this.options.root()
      if (!root || (dir !== root && !this.allowed(dir))) throw Error('请选择项目内的文件夹')
      const view = this.enabled(key).manifest.views.find((v) => v.id === viewId), suffix = view?.create && createSuffix(view)
      if (!view || !suffix) throw Error('插件不能新建此类内容')
      const path = await freeName(dir, '未命名' + suffix)
      if (view.files) await fs.writeFile(path, '', { flag: 'wx' }); else await fs.mkdir(path)
      return path
    })
    handle('plugins:install', async (_, key: string) => {
      const plugin = store.get(key)
      // On Windows a running program keeps its files.
      if (plugin) await this.apps.get('user:' + plugin.id)?.stop()
      const installed = await store.install(key), version = store.get(key)?.manifest?.version
      this.activity.note(key, 'allow', '已安装 ' + version)
      this.activity.note(installed, 'allow', '已安装 ' + version)
      await store.scan()
      return installed
    })
    handle('plugins:looks', (_, looks: Record<'now' | 'light' | 'dark', HostLook>) => {
      if (!looks?.now?.tokens || !looks.light?.tokens || !looks.dark?.tokens) return
      this.looks = looks
      this.dev.look(looks.now)
    })
    handle('plugins:devUrl', async (_, key: string) => { this.known(key); if (!store.get(key)?.source) return null; await this.serveDev(); return this.dev.url(key) ?? null })
    handle('plugins:home', () => join(homedir(), '唐伯虎插件'))
    handle('plugins:link', async (_, source: string) => { if (typeof source !== 'string' || !isAbsolute(source)) throw Error('请选择文件夹'); const key = await store.link(source); await this.leave(source, 'guide.md', appManual); return key })
    // An absolute place makes a source folder there. Without one it is a plugin for files of this project.
    handle('plugins:writable', () => this.writable())
    handle('plugins:develop', async (_, name: string, id: string, place?: string, point?: string) => {
      if (point !== undefined && (typeof point !== 'string' || !place)) throw Error('请选择源码目录的位置')
      if (place !== undefined && (typeof place !== 'string' || !isAbsolute(place))) throw Error('请选择源码目录的位置')
      const title = z.string().trim().min(1).max(40).parse(name)
      const plugin = await store.develop(id, place ? point ? await this.starterOf(point, pluginId.parse(id), title) : appStarter(id, title) : starter(id, title), place ? { ...(point && { adds: [point] }), place, name: title.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/^[. ]+|[. ]+$/g, '') || id } : undefined).catch((error) => { throw error.code === 'EEXIST' ? Error('已有同名插件') : error })
      if (plugin.source) { await this.serveDev(); await this.leave(plugin.source, 'guide.md', appManual) }
      return { key: plugin.key, dir: plugin.source ?? plugin.dir }
    })
  }
  private known(key: string) { if (typeof key !== 'string' || !this.store.get(key)) throw Error('插件不存在，请刷新') }
  private async decorateOne(path: string) {
    const { statEntry } = await import('../localSource')
    const entry = await statEntry(path, false)
    return entry && (await this.decorate([entry]))[0]
  }

  async dispose() {
    this.cloud?.dispose()
    this.offers?.dispose()
    this.cloud = undefined
    this.store?.dispose()
    const stopping = [...this.grants.values()].map((g) => g.process?.close())
    for (const token of [...this.grants.keys()]) this.revoke(token)
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.dev.close()
    this.gateway.close()
    await Promise.all([...stopping, this.apps.close(), this.servers.close()])
    await this.activity.flush()
  }
}

/** A working page to change, rather than an empty folder. The pattern matches nothing until it is edited. */
const starter = (id: string, name: string): Record<string, string> => ({
  'plugin.json': JSON.stringify({ id, name, version: '0.1.0', api: 1, views: [{ id: 'main', title: name, entry: 'ui/index.html', files: ['*.' + id] }] }, null, 2) + '\n',
  'ui/index.html': `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.6 system-ui, sans-serif; }
  pre { padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); overflow: auto; }
</style>
<h1 id="name"></h1>
<pre id="content"></pre>
<script src="bohu.js"></script>
<script>
  async function show() {
    const { target } = await bohu.ready
    document.getElementById('name').textContent = target.name
    try { document.getElementById('content').textContent = (await bohu.files.read()).text || '空文件' }
    catch (error) { document.getElementById('content').textContent = '读取失败：' + error.message }
  }
  show()
  bohu.on('change', show)
</script>
`,
})
const activityText = (list: PluginActivity[]) => list.map((l) => `${new Date(l.at).toLocaleString('sv')} ${l.kind}${l.phone ? ' (手机)' : ''} ${l.text}${l.ms === undefined ? '' : ` ${l.ms}ms`}${l.n ? ` ×${l.n}` : ''}\n`).join('')

const sourceRules = '目录怎么安排、用什么语言、框架和构建工具都可以。编号 id 可以在第一次安装前改成有意义的英文。唯一的约定是：plugin.json 所在的文件夹就是会运行和安装的部分，页面、后台程序和它们用到的文件都要在里面。需要构建时把结果写到 plugin/、dist/、build/ 或 out/，它们优先于其他位置，node_modules 留在外面。'
/** For agents that do not run in this application. It is short, since the client's own already knows all this. */
const agentsFile = (name: string) => `# ${name}

这是一个唐伯虎插件的源码目录。

- ${sourceRules}
- 写法见 .bohu/dev/guide.md，由唐伯虎生成。如果你有 plugin_guide 工具，用它按需查阅，不用读这个文件。
- 唐伯虎运行时，保存后开发版自动更新，并自动检查，约三秒后结果写在 .bohu/dev/check.json。ok 为 true 才算完成。
- check.json 里的 url 是开发版的本机地址，可以用浏览器打开、截图、点击和调试，加 ?theme=dark 看深色主题。界面有变化时先看过画面。
- 界面和后台的输出、报错、调用记录在 .bohu/dev/log.txt，最新的在最后。
- 开发版的数据和安装后的数据是分开的。安装由用户在唐伯虎里点「安装」，不要自己复制文件。
`
/** It already shows something in the sidebar while the conversation begins. */
const appStarter = (id: string, name: string): Record<string, string> => ({
  'AGENTS.md': agentsFile(name),
  'CLAUDE.md': '@AGENTS.md\n',
  '.gitignore': 'node_modules/\n.DS_Store\n.canvas/\n',
  'plugin/plugin.json': JSON.stringify({ id, name, version: '0.1.0', api: 1, app: { entry: 'ui/index.html' } }, null, 2) + '\n',
  'plugin/ui/index.html': `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 8px; background: var(--bg); color: var(--muted); font: 14px/1.6 system-ui, sans-serif; }
  h1 { margin: 0; color: var(--text); font-size: 18px; font-weight: 600; }
</style>
<h1></h1>
<p>从这里开始。保存后会自动更新。</p>
<script src="bohu.js"></script>
<script>bohu.ready.then(({ target }) => { document.querySelector('h1').textContent = target.name })</script>
`,
})
