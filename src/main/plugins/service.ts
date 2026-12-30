import { promises as fs, watch, type FSWatcher } from 'node:fs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { createSuffix, lintManifest, matchesName, pluginCalls, pluginGuide, requiredPermissions, type EntryPlugin, type PluginPage as PluginOpen, type PluginCall, type PluginView, type LookKind } from '@core/plugins'
import { compareEntries } from '@core/directoryUpdates'
import { seedStatusLabel } from '@core/seed'
import { entryRevision, fileTypeOf, IGNORED_DIRS, type Entry } from '@core/types'
import { atomicFile } from '../projectStorage'
import { freeName } from '../localSource'
import { pathWithin } from '../pathWithin'
import { streamFile } from '../streamFile'
import type { HostedTools } from '../agents/hostedTools'
import type { Broadcast, Caller, Registry } from '../host'
import { presetProblem } from '@core/draftPreset'
import { Companion } from './companion'
import { PluginFiles } from './files'
import { pageLibrary, runner } from './page'
import { PluginProcess } from './process'
import { PluginCloud, type CloudOptions, type ShippedPlugin } from './cloud'
import { PluginStore, type ActivePlugin, type OfficialPlugin } from './store'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.ico': 'image/x-icon', '.avif': 'image/avif', '.csv': 'text/csv; charset=utf-8', '.xml': 'application/xml',
}
export interface CheckResult { problems: string[]; notes: string[] }
const markOf = (file: string) => fs.stat(file).then((s) => s.mtimeMs + ':' + s.size, () => '')
interface Grant { plugin: ActivePlugin; view: PluginView; path: string; files: PluginFiles; caller?: Caller; root: string; process?: PluginProcess; watcher?: FSWatcher; /** Files the page saved a moment ago, as it left them. */ saved: Map<string, string>; others: Map<string, { watcher: FSWatcher; names: Map<string, string> }>; stop: AbortController; wrote: number; /** The page takes requests of a conversation. */ answers?: true }

export interface PluginOptions {
  userData: string
  /** Plugins shipped with the application. They are copied out, since a process cannot start inside an archive. */
  builtin?: string
  /** Lets newer versions of them come from the cloud. Without it only the copies in the application are used. */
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
  private answers = new Map<string, (result: { value?: unknown; error?: string }) => void>()
  private checks = new Map<string, (result: { errors: string[]; text: string; ready: boolean }) => void>()
  private runnerFile = ''
  private callers = new WeakSet<Caller>()
  constructor(private options: PluginOptions) {}

  async start(registry: Registry) {
    const { userData, builtin } = this.options
    const runtime = join(userData, 'plugin-runtime')
    await fs.mkdir(runtime, { recursive: true, mode: 0o700 })
    this.runnerFile = join(runtime, 'runner-' + createHash('sha256').update(runner).digest('hex').slice(0, 12) + '.mjs')
    await atomicFile(this.runnerFile, runner)
    const shipped = builtin ? await this.unpack(builtin, join(runtime, 'builtin')).then((dir) => this.shipped(dir)).catch((error) => { console.warn('Built-in plugins unavailable', error); return [] }) : []
    this.official = shipped
    this.store = new PluginStore(userData, () => this.official, (keys) => {
      // A page keeps the files it was opened with only in memory. Reopen it with the new version.
      for (const grant of this.grants.values()) if (keys.includes(grant.plugin.key)) void grant.process?.stop()
      this.options.broadcast('plugins:changed', keys)
    })
    await this.store.start()
    if (this.options.cloud) {
      this.cloud = new PluginCloud(join(runtime, 'cloud'), this.options.cloud, shipped, (id) => this.store.agreed(id), () => this.settle())
      await this.cloud.start()
      this.official = this.cloud.choose()
      void this.cloud.tidy()
      this.cloud.schedule()
    }
    this.register(registry)
    await this.store.scan(this.options.root())
  }
  /** What came with the application. One without a valid manifest is still listed, with its problems. */
  private async shipped(dir: string): Promise<ShippedPlugin[]> {
    const items = (await fs.readdir(dir, { withFileTypes: true })).filter((item) => item.isDirectory() && !item.name.startsWith('.'))
    return Promise.all(items.map(async ({ name }) => {
      const manifest = await fs.readFile(join(dir, name, 'plugin.json'), 'utf8').then((text) => lintManifest(JSON.parse(text), () => true).manifest).catch(() => undefined)
      return { id: name, dir: join(dir, name), version: manifest?.version ?? '0.0.0', permissions: manifest ? requiredPermissions(manifest) : [] }
    }))
  }
  /** Moves to the best versions here. A plugin with an open page waits until the page is closed, so nobody's work is reloaded. */
  private settle() {
    if (!this.cloud) return
    const open = new Set([...this.grants.values()].map((g) => g.plugin.key)), before = new Map(this.official.map((p) => [p.id, p]))
    const next = this.cloud.choose().map((p) => open.has('builtin:' + p.id) ? { ...before.get(p.id)!, update: p.update } : p)
    if (next.every((p) => before.get(p.id)?.dir === p.dir && before.get(p.id)?.update?.version === p.update?.version)) return
    this.official = next
    const scan: Promise<unknown> = this.store.scan().catch(() => {}).finally(() => { if (this.switching === scan) this.switching = undefined })
    this.switching = scan
  }
  private async unpack(from: string, to: string) {
    await fs.rm(to, { recursive: true, force: true })
    // Copy by reading: the source may be inside an application archive.
    const copy = async (source: string, target: string) => {
      await fs.mkdir(target, { recursive: true })
      for (const name of await fs.readdir(source)) {
        const at = join(source, name)
        if ((await fs.stat(at)).isDirectory()) await copy(at, join(target, name))
        else await fs.writeFile(join(target, name), await fs.readFile(at))
      }
    }
    await copy(from, to)
    return fs.realpath(to)
  }

  async openRoot(root: string) {
    for (const token of [...this.grants.keys()]) this.revoke(token)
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

  private async grant(plugin: ActivePlugin, view: PluginView, path: string, caller?: Caller, hidden = false) {
    const root = this.options.root()
    if (!root || !(hidden || this.allowed(path))) throw Error('文件不在当前项目内')
    const [target, project] = await Promise.all([fs.realpath(path), fs.realpath(root)])
    if (!pathWithin(project, target)) throw Error('文件不在当前项目内')
    const folder = (await fs.stat(target)).isDirectory()
    const has = (p: string) => plugin.permissions.includes(p as never)
    const token = randomBytes(24).toString('hex')
    const files = new PluginFiles({ target, folder, project, readonly: !!view.readonly, readProject: has('project:read') || has('project:write'), writeProject: has('project:write') })
    const grant: Grant = { plugin, view, path, files, caller, root, stop: new AbortController(), wrote: 0, saved: new Map(), others: new Map() }
    this.grants.set(token, grant)
    if (caller) {
      let timer: NodeJS.Timeout | undefined
      const changed = () => {
        clearTimeout(timer)
        timer = setTimeout(async () => {
          // What the page saved itself is no news, unless someone else changed it right after.
          const own = Date.now() - grant.wrote <= 400, saved = [...grant.saved]
          grant.saved.clear()
          if (!own || (await Promise.all(saved.map(async ([file, mark]) => await markOf(file) !== mark))).some(Boolean)) caller.send('plugins:event', token, 'change', null)
        }, 150)
      }
      // Saving replaces a file, so a watch on the file itself would stay with the old one. Its folder sees every change.
      const name = basename(target).normalize(), seen = (_: string, file: string | null) => { if (folder || !file || file.normalize() === name) changed() }
      try { grant.watcher = watch(folder ? target : dirname(target), { recursive: folder, persistent: false }, seen); grant.watcher.on('error', () => grant.watcher?.close()) } catch { /* The page can still reload by itself. */ }
    }
    return { token, folder }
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
    if (caller && !this.callers.has(caller)) {
      this.callers.add(caller)
      caller.onClose(() => { for (const [token, grant] of [...this.grants]) if (grant.caller === caller) this.revoke(token) })
    }
    const origin = this.originOf(plugin, view)
    return { token, base: (origin ? this.options.origins! : this.options.pages)(token), page: view.entry, key, view: viewId, title: view.title, readonly: !!view.readonly, folder, ...(view.bare && plugin.scope === 'builtin' && { bare: true }), ...(origin && { origin: true }), name: basename(path), ...this.whereabouts(plugin, path), version: plugin.digest.slice(0, 12) }
  }
  private originOf(plugin: ActivePlugin, view: PluginView) { return !!view.origin && !!this.options.origins && plugin.scope === 'builtin' }
  private whereabouts(plugin: ActivePlugin, path: string) {
    return plugin.permissions.some((p) => p.startsWith('project:')) ? { path: relative(this.options.root()!, path).split(sep).join('/') } : {}
  }
  private revoke(token: string) {
    const grant = this.grants.get(token)
    if (!grant) return
    this.grants.delete(token)
    grant.stop.abort()
    grant.watcher?.close()
    for (const { watcher } of grant.others.values()) watcher.close()
    void grant.process?.close()
    if (this.originOf(grant.plugin, grant.view)) this.options.forget?.(token)
    if (grant.plugin.scope === 'builtin') this.settle()
  }
  private use(caller: Caller, token: string) {
    const grant = this.grants.get(token)
    if (!grant || (grant.caller && grant.caller !== caller) || grant.root !== this.options.root()) throw Error('插件页面已失效，请重新打开')
    return grant
  }

  private async call(caller: Caller, token: string, method: PluginCall, raw: unknown[]) {
    const grant = this.use(caller, token), spec = Object.hasOwn(pluginCalls, method) ? pluginCalls[method] : undefined
    if (!spec || 'ui' in spec) throw Error('没有这个接口：' + method)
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
        await this.options.onEdit?.(grant.root, path, 'before')
        grant.wrote = Date.now()
        const result = method === 'files.write' ? await plain(files.write(a, b, c)) : undefined
        if (!result) await plain(files.remove(a))
        await this.wrote(grant, path)
        return result && { revision: result.revision }
      }
      case 'project.media': return this.media(grant, a)
      case 'project.find': return this.search(grant, (name) => a.some((pattern: string) => matchesName(pattern, name)))
      case 'project.siblings': return this.siblings(grant)
      case 'storage.get': return (await this.storage(grant.plugin.id))[a] ?? null
      case 'storage.set': return this.setStorage(grant.plugin.id, a, b)
      case 'settings.get': return plain(new Companion(a ? await this.other(grant, a, false) : grant.path, grant.plugin.id).get())
      case 'settings.set': {
        if (grant.view.readonly) throw Error('此视图只能查看，不能修改')
        const path = c ? await this.other(grant, c, true) : grant.path, result = await plain(new Companion(path, grant.plugin.id).set(a, b))
        for (const [open, g] of this.grants) if (g !== grant && g.plugin.id === grant.plugin.id && await fs.realpath(g.path).catch(() => '') === await fs.realpath(path)) g.caller?.send('plugins:event', open, 'settings', null)
        return result
      }
      case 'settings.lost': return plain(new Companion(grant.path, grant.plugin.id).lost())
      case 'settings.adopt': return plain(new Companion(grant.path, grant.plugin.id).adopt(a))
      case 'presets.list': return this.presets(grant.plugin.id)
      case 'agent.ready': grant.answers = true; return
      case 'agent.answer': return void this.answers.get(a)?.(b)
      case 'backend.call': return (await this.backend(grant, token)).call(a, b, grant.stop.signal)
    }
  }
  private async wrote(grant: Grant, path: string) {
    grant.wrote = Date.now()
    grant.saved.set(path, await markOf(path))
    this.options.onEdit?.(grant.root, path, 'after')
    // A plugin folder is not watched by the canvas, so its picture would stay behind.
    this.options.broadcast('fs:changed', { root: grant.root, paths: [dirname(grant.path), ...(pathWithin(await fs.realpath(grant.path), path) ? [] : [dirname(path)])] })
  }
  /** Bytes a page sends to its own address, in pieces. A message would have to carry them as text. */
  private async receive(grant: Grant, req: Request, url: URL, path: string) {
    const data = Buffer.from(await req.arrayBuffer()), at = Number(url.searchParams.get('at')), total = Number(url.searchParams.get('total'))
    if (data.length > 32 * 1024 * 1024) throw Error('每次最多写入 32 MB')
    if (!at) await this.options.onEdit?.(grant.root, await grant.files.locate(path, true), 'before')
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
  private async preset(plugin: { dir: string }, id: string, file: string): Promise<{ value?: unknown; problem?: string }> {
    try {
      const path = join(plugin.dir, file)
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
    return (await this.options.entries?.(dirname(grant.path)) ?? []).filter((e) => e.kind === 'file').map((e) => ({
      name: e.name, path: 'project:' + relative(grant.root, e.path).split(sep).join('/'), type: e.fileType, mtime: e.mtime, id: e.id, seed: e.seed, status: e.seed && seedStatusLabel(e.seed),
    }))
  }
  private async dataDir(id: string) {
    const dir = join(this.options.userData, 'plugin-data', id)
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    return fs.realpath(dir)
  }
  private stores = new Map<string, Promise<unknown>>()
  private async storage(id: string): Promise<Record<string, unknown>> {
    try { return JSON.parse(await fs.readFile(join(await this.dataDir(id), 'storage.json'), 'utf8')) } catch { return {} }
  }
  private setStorage(id: string, key: string, value: unknown) {
    const run = (this.stores.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const text = JSON.stringify({ ...await this.storage(id), [key]: value })
      if (text.length > 1024 * 1024) throw Error('插件设置合计不能超过 1 MB')
      await atomicFile(join(await this.dataDir(id), 'storage.json'), text)
    })
    this.stores.set(id, run)
    return run
  }
  private async backend(grant: Grant, token: string) {
    const { plugin } = grant
    if (!plugin.manifest.main) throw Error('插件没有后台程序')
    if (grant.process) return grant.process
    const [data, dir, runnerFile, target, project, tools] = await Promise.all([this.dataDir(plugin.id), fs.realpath(plugin.dir), fs.realpath(this.runnerFile),
      fs.realpath(grant.path), fs.realpath(grant.root), plugin.permissions.includes('process') ? this.options.tools?.() : undefined])
    return grant.process ??= new PluginProcess({ runner: runnerFile, dir, main: join(dir, plugin.manifest.main), data, target, project, permissions: plugin.permissions, tools,
      onEvent: (name, value) => {
        grant.wrote = 0
        grant.caller?.send('plugins:event', token, name, value)
      } })
  }

  // ---- Page and file addresses ----

  /** @param rest token/ui/… for the plugin's own files, token/file/… for what it may read */
  isOpen(token: string) { return this.grants.get(token)?.root === this.options.root() }
  async serve(req: Request, rest: string): Promise<Response> {
    const at = rest.indexOf('/'), next = rest.indexOf('/', at + 1)
    const grant = this.grants.get(rest.slice(0, at))
    if (!grant || next < 0 || grant.root !== this.options.root()) return new Response('expired', { status: 404 })
    const area = rest.slice(at + 1, next)
    let path: string
    try { path = rest.slice(next + 1).split('/').map(decodeURIComponent).join('/') } catch { return new Response('bad path', { status: 400 }) }
    const url = new URL(req.url), base = url.href.slice(0, url.href.indexOf(rest.slice(0, at)) + at) + '/'
    // The same page under the application's own address stays without an origin.
    const own = this.originOf(grant.plugin, grant.view) && url.href.startsWith(this.options.origins!(rest.slice(0, at)))
    const online = grant.plugin.permissions.includes('network') ? ' https: wss:' : ''
    if (area === 'site' || area === 'web') return this.site(grant, req, path, base, area === 'web' && !!online)
    const headers = {
      'Content-Security-Policy': [`default-src 'none'`, `script-src ${base} 'unsafe-inline' 'wasm-unsafe-eval' blob:`, `style-src ${base} 'unsafe-inline'`, `img-src ${base} blob: data:${online}`,
        `media-src ${base} blob: data:${online}`, `font-src ${base} data:`, `connect-src ${base} blob: data:${online}`, `worker-src ${base} blob:`, `frame-src ${base}${online}`, `base-uri 'none'`, `form-action 'none'`, 'sandbox allow-scripts allow-forms allow-pointer-lock' + (own ? ' allow-same-origin' : '')].join('; '),
      // The page has no origin of its own, so even its own files count as cross-origin.
      'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    }
    try {
      if (req.method === 'POST') {
        if (area !== 'file') return new Response('not found', { status: 404, headers })
        try { await this.receive(grant, req, url, path) } catch (error) { return new Response(error instanceof Error ? error.message : String(error), { status: 400, headers }) }
        return new Response(null, { status: 204, headers })
      }
      let file: string
      if (area === 'ui') {
        if (basename(path) === 'bohu.js') return new Response(pageLibrary, { headers: { ...headers, 'Content-Type': TYPES['.js'] } })
        const dir = await fs.realpath(grant.plugin.dir)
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
  private async site(grant: Grant, req: Request, path: string, base: string, online: boolean) {
    const area = base + (online ? 'web/' : 'site/'), net = online ? ' https:' : ''
    const headers: Record<string, string> = {
      'Content-Security-Policy': [`default-src 'none'`, `script-src ${area} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:${net}`, `style-src ${area} 'unsafe-inline'${net}`, `img-src ${area} blob: data:${net}`, `media-src ${area} blob: data:${net}`,
        `font-src ${area} data:${net}`, `connect-src ${online ? 'https: wss: blob: data:' : area + ' blob: data:'}`, `worker-src blob:`, `frame-src ${area} blob: data:${net}`, `form-action ${online ? 'https:' : `'none'`}`, 'sandbox allow-scripts allow-forms allow-modals allow-pointer-lock'].join('; '),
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
      const { token } = await this.grant(plugin, view, entry.path)
      try {
        const file = await this.grants.get(token)!.files.locate(view.thumbnail.file)
        return (await fs.stat(file)).size <= 20 * 1024 * 1024 ? await fs.readFile(file) : null
      } catch { return null } finally { this.revoke(token) }
    }
    const readable = { ...view, readonly: true as const }
    const { token, folder } = await this.grant(plugin, readable, entry.path)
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
    if (plugin.state === 'changed') return { problems: [], notes: ['清单有效。插件新增了权限（' + plugin.permissions.join('、') + '），需要用户在「插件」中确认后才能运行。请告诉用户去确认，然后再检查。'] }
    if (plugin.state !== 'on' || !plugin.manifest) return { problems: ['插件未启用，请让用户在「插件」中启用'], notes }
    const root = this.options.root()!, active = plugin as ActivePlugin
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
        const id = randomUUID()
        const outcome = await new Promise<{ errors: string[]; text: string; ready: boolean } | null>((resolve) => {
          this.checks.set(id, resolve)
          this.options.broadcast('plugins:check', id, opened)
          setTimeout(() => resolve(null), 12_000).unref()
        })
        this.checks.delete(id)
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

  /** Tools for a conversation that works inside a plugin's folder. */
  bridge(cwd: string) {
    const root = this.options.root()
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

  private register({ handle }: Registry) {
    const store = this.store
    handle('plugins:list', () => store.scan(this.options.root()))
    handle('plugins:look', (_, key: string, kind: LookKind) => store.look(key, kind).catch(() => null))
    handle('plugins:enable', (_, key: string, on: boolean, seen?: string[]) => store.enable(key, !!on, Array.isArray(seen) ? seen : []))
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
    handle('plugins:close', (caller, token: string) => { if (this.grants.get(token)?.caller === caller) this.revoke(token) })
    handle('plugins:call', (caller, token: string, method: PluginCall, args: unknown[]) => this.call(caller, token, method, args))
    handle('plugins:resolve', async (caller, token: string, path: string) => (await this.decorateOne(await this.use(caller, token).files.locate(path))))
    handle('plugins:log', (caller, token: string) => this.use(caller, token).process?.log ?? [])
    handle('plugins:picture', (caller, entry: Entry) => this.picture(caller, entry).catch(() => null))
    handle('plugins:keepPicture', (caller, token: string, entry: Entry, data: string) => this.keepPicture(caller, token, entry, data).finally(() => this.revoke(token)))
    handle('plugins:checked', (_, id: string, result: { errors: string[]; text: string; ready: boolean }) => this.checks.get(id)?.(z.object({ errors: z.string().array().max(100), text: z.string().max(5000), ready: z.boolean() }).parse(result)))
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
    handle('plugins:develop', async (_, name: string, id: string) => {
      const title = z.string().trim().min(1).max(40).parse(name)
      const plugin = await store.develop(id, starter(id, title)).catch((error) => { throw error.code === 'EEXIST' ? Error('项目里已有同名插件') : error })
      return { key: plugin.key, dir: plugin.dir }
    })
  }
  private async decorateOne(path: string) {
    const { statEntry } = await import('../localSource')
    const entry = await statEntry(path, false)
    return entry && (await this.decorate([entry]))[0]
  }

  async dispose() {
    this.cloud?.dispose()
    this.cloud = undefined
    this.store?.dispose()
    const stopping = [...this.grants.values()].map((g) => g.process?.close())
    for (const token of [...this.grants.keys()]) this.revoke(token)
    await Promise.all(stopping)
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
