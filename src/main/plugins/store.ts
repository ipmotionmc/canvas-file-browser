import { watch, promises as fs, type FSWatcher } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { newer } from '@core/macRelease'
import { addsOf, isLook, lintManifest, lookLimits, may, opensOf, permissionPoints, platformNames, pointsOf, pluginId, requiredPermissions, serverTargets, type LookKind, type PluginInfo, type PluginManifest, type PluginPermission, type PluginPoint, type PluginScope, type ServerTarget } from '@core/plugins'
import { freeName } from '../localSource'
import { atomicFile } from '../projectStorage'

const MAX_FILES = 2000, MAX_BYTES = 100 * 1024 * 1024
export const projectPlugins = (root: string) => join(root, '.bohu', 'plugins')

const grant = z.object({ permissions: z.string().array(), digest: z.string(), dev: z.boolean().optional() })
const saved = z.object({
  version: z.literal(1),
  /** What the user agreed to, by plugin key. A project plugin's key contains the project path. */
  enabled: z.record(z.string(), grant),
  disabled: z.string().array(),
  /** Items the user chose to see the ordinary way. */
  plain: z.string().array(),
})
/** In a file of its own: an older version of the application would drop what it does not know when it saves the other. */
const savedMore = z.object({
  version: z.literal(1),
  /** Folders with the source of plugins that run from there. */
  sources: z.string().array().default([]),
  grants: z.record(z.string(), z.object({
    opens: z.string().array().optional(),
    /** The points of other plugins it may add to. */
    adds: z.string().array().optional(),
    /** The folder with its data. Another plugin with the same id has another one. */
    data: z.string().regex(/^[\w.-]+$/).optional(),
    /** The user lets every change run at once while it is written, also with the right to start programs. */
    auto: z.boolean().optional(),
    from: z.string().optional(),
    /** The project each plugin it uses works on for it. */
    uses: z.record(z.string(), z.string()).optional(),
    /** Switched off one by one, for plugins of the application as well. */
    denied: z.string().array().optional(),
  })).default({}),
  /** Data of plugins that were removed, for when they are installed from the same source again. */
  kept: z.record(z.string(), z.string().regex(/^[\w.-]+$/)).default({}),
  /** Those of ours that are installed. Missing in a profile from when they came with the application. */
  own: z.string().array().optional(),
})
export interface LoadedPlugin extends PluginInfo { digest: string; /** The name of the folder with its data. */ data: string }
export type ActivePlugin = LoadedPlugin & { manifest: PluginManifest }

/** What runs is the plugin without what the user switched off, so nothing after this has to think of it. */
function granted(plugin: ActivePlugin): ActivePlugin {
  if (!plugin.denied.length) return plugin
  const { manifest, permissions } = plugin, { main, app, views, projects, server, provides, uses, extends: adds, ...rest } = manifest
  return { ...plugin, permissions: permissions.filter((p) => may(plugin, p)), opens: may(plugin, 'files') ? plugin.opens : [],
    manifest: { ...rest, views: may(plugin, 'files') ? views : [], ...(projects && may(plugin, 'files') && { projects }), ...(main && may(plugin, 'backend') && { main }), ...(uses && may(plugin, 'plugins') && { uses }), ...(adds && may(plugin, 'extends') && { extends: adds }), ...(provides && may(plugin, 'process') && { provides }),
      ...(app && { app: { ...app, background: may(plugin, 'background') && may(plugin, 'backend') ? app.background : undefined } }), ...(server && may(plugin, 'process') && { server: { ...server, keep: !!server.keep && may(plugin, 'background') } }) } }
}

export interface Contents { digest: string; files: Set<string> }
/** Where a plugin of ours runs from. Whoever puts one here has checked that it is ours: this is what its rights rest on. */
export interface OfficialPlugin { id: string; dir: string; contents?: Contents; update?: PluginInfo['update'] }

/** Regular files only: a link could point at anything on this computer. */
async function listed(dir: string) {
  const files: string[] = []
  let bytes = 0
  async function walk(at: string) {
    for (const item of (await fs.readdir(at, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (item.name.startsWith('.')) continue
      const path = join(at, item.name)
      if (item.isDirectory()) await walk(path)
      else if (item.isFile()) {
        bytes += (await fs.stat(path)).size
        files.push(path)
        if (files.length > MAX_FILES || bytes > MAX_BYTES) throw Error('插件过大，最多 2000 个文件、100 MB。把要运行的文件放进单独的文件夹，例如 plugin 或 dist，node_modules 留在外面')
      } else throw Error('插件不能包含链接：' + relative(dir, path))
    }
  }
  await walk(dir)
  return files.map((path) => ({ path, name: relative(dir, path).split(sep).join('/') }))
}
export async function contents(dir: string): Promise<Contents> {
  const files = await listed(dir), hash = createHash('sha256')
  for (const { path, name } of files) hash.update(name + '\0').update(createHash('sha256').update(await fs.readFile(path)).digest())
  return { digest: hash.digest('hex'), files: new Set(files.map((f) => f.name)) }
}
/** Copies what the digest names and nothing else. The bytes that are checked are the ones that are written. */
export async function copyExact(dir: string, to: string, digest: string) {
  const hash = createHash('sha256'), names = new Set<string>()
  await fs.mkdir(to, { recursive: true, mode: 0o700 })
  for (const { path, name } of await listed(dir)) {
    const data = await fs.readFile(path)
    hash.update(name + '\0').update(createHash('sha256').update(data).digest())
    await fs.mkdir(dirname(join(to, name)), { recursive: true })
    await fs.writeFile(join(to, name), data)
    names.add(name)
  }
  if (hash.digest('hex') !== digest) throw Error('文件刚刚有变化，请重试')
  if (!names.has('plugin.json')) return
  // The programs named in it have to start. Nothing else may.
  const { manifest } = lintManifest(JSON.parse(await fs.readFile(join(to, 'plugin.json'), 'utf8')), () => true)
  for (const path of Object.values(manifest?.server?.run ?? {})) if (names.has(path)) await fs.chmod(join(to, path), 0o755)
}

const OUTPUTS = ['plugin', 'dist', 'build', 'out', '']
/**
 * The part of a source folder that runs: wherever its plugin.json is. How the rest is arranged is up to whoever
 * writes it. What a build made comes before what it was made from.
 */
async function output(source: string, deep: boolean) {
  const has = (dir: string) => fs.stat(join(dir, 'plugin.json')).then((s) => s.isFile(), () => false)
  for (const name of OUTPUTS) if (await has(join(source, name))) return join(source, name)
  if (!deep) return
  let level = [source]
  for (let depth = 0; depth < 3 && level.length; depth++) {
    const next: string[] = []
    for (const dir of level) for (const item of await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
      if (item.isDirectory() && !item.name.startsWith('.') && item.name !== 'node_modules' && next.length < 200) next.push(join(dir, item.name))
    // A package can have one of these outputs of its own.
    for (const dir of [...next].sort((a, b) => Number(OUTPUTS.includes(basename(b))) - Number(OUTPUTS.includes(basename(a))))) if (await has(dir)) return dir
    level = next
  }
}
export const devKey = (source: string) => 'dev:' + createHash('sha256').update(source).digest('hex').slice(0, 16)
/** Where the client leaves what an agent wants to know while it works, whichever agent it is. */
export const devFolder = (source: string) => join(source, '.bohu', 'dev')

/** Finds plugins and remembers which ones the user allowed. Nothing in a project can enable itself. */
export class PluginStore {
  private plugins = new Map<string, LoadedPlugin>()
  private state: z.infer<typeof saved> = { version: 1, enabled: {}, disabled: [], plain: [] }
  private more: z.infer<typeof savedMore> = { version: 1, sources: [], grants: {}, kept: {} }
  private moreFile: string
  private adopted = false
  private shipped = new Map<string, Promise<Contents>>()
  private watchers: FSWatcher[] = []
  private timer?: NodeJS.Timeout
  private again?: NodeJS.Timeout
  private root: string | null = null
  private file: string
  private tail: Promise<unknown> = Promise.resolve()
  /** Plugins of the user. A folder that appears here is found at once, and runs after the user agreed. */
  own: string
  constructor(readonly userData: string, private builtin: () => OfficialPlugin[], private onChange: (keys: string[]) => void, /** Of the application, when it is known. */ private version?: string, /** Ids of all of ours, whether they are here or not. */ private ours: string[] = []) { this.file = join(userData, 'plugins.json'); this.moreFile = join(userData, 'plugins-more.json'); this.own = join(userData, 'plugins') }

  async start() {
    await fs.mkdir(this.own, { recursive: true, mode: 0o700 })
    this.own = await fs.realpath(this.own)
    try { this.state = saved.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Plugin choices could not be read, all are off', error) }
    try { this.more = savedMore.parse(JSON.parse(await fs.readFile(this.moreFile, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Sources of plugins could not be read', error) }
  }
  private queue<T>(work: () => Promise<T>) { const run = this.tail.then(work, work); this.tail = run.catch(() => {}); return run }
  private save() { return fs.mkdir(this.userData, { recursive: true }).then(() => atomicFile(this.file, JSON.stringify(this.state, null, 2))).then(() => atomicFile(this.moreFile, JSON.stringify(this.more, null, 2))) }

  private key = (scope: PluginScope, id: string) => scope === 'project' ? 'project:' + createHash('sha256').update(this.root!).digest('hex').slice(0, 16) + ':' + id : scope + ':' + id
  private denied(key: string) { return (this.more.grants[key]?.denied ?? []).filter((p): p is PluginPoint => Object.hasOwn(permissionPoints, p)) }
  /** Plugins that were enabled before this distinction shared a folder by id, and keep it. */
  private dataName(scope: PluginScope, id: string, key: string) {
    return scope === 'builtin' ? id : this.more.grants[key]?.data ?? (scope !== 'dev' && this.state.enabled[key] ? id : scope === 'user' ? 'user.' + id : key.replaceAll(':', '.'))
  }
  private async read(scope: PluginScope, dir: string, official?: OfficialPlugin, source?: { dir: string; id: string }): Promise<LoadedPlugin> {
    const id = official?.id ?? source?.id ?? basename(dir), key = source ? devKey(source.dir) : this.key(scope, id)
    const base = { key, id, scope, dir, digest: '', permissions: [] as PluginPermission[], opens: [] as string[], denied: this.denied(key), data: this.dataName(scope, id, key), ...(official?.update && { update: official.update }), ...(source && { source: source.dir, dev: true }), ...(scope === 'user' && this.more.grants[key]?.from && { from: this.more.grants[key].from }) }
    if (!source && !pluginId.safeParse(id).success) return { ...base, state: 'invalid', problems: ['文件夹名称需与插件编号一致，只用小写字母、数字和短横线'] }
    try {
      // Ours was checked against its signed digest and stays as it is.
      const known = official ? this.shipped.get(dir) ?? (official.contents ? Promise.resolve(official.contents) : contents(dir)) : contents(dir)
      if (official) this.shipped.set(dir, known)
      const { digest, files } = await known
      if (!files.has('plugin.json')) return { ...base, state: 'invalid', problems: ['缺少 plugin.json'] }
      let raw: unknown
      try { raw = JSON.parse(await fs.readFile(join(dir, 'plugin.json'), 'utf8')) } catch (error) { return { ...base, state: 'invalid', problems: ['plugin.json 不是有效的 JSON：' + (error as Error).message] } }
      const { manifest, problems } = lintManifest(raw, (path) => files.has(path))
      for (const kind of ['icon', 'cover'] as const) {
        const path = manifest?.look?.[kind], bytes = path && files.has(path) ? await fs.readFile(join(dir, path)) : undefined
        if (path && bytes) problems.push(...(bytes.length > lookLimits[kind] ? [`look.${kind}：图片最大 ${lookLimits[kind] / 1024} KB`] : !isLook(path, bytes) ? [`look.${kind}：${path} 不是有效的图片`] : []))
      }
      if (manifest?.platforms && !manifest.platforms.includes(process.platform as 'darwin')) problems.push('platforms：这个插件只支持 ' + manifest.platforms.map((p) => platformNames[p]).join('、'))
      if (manifest?.requires && this.version && newer(manifest.requires, this.version)) problems.push('requires：需要唐伯虎 ' + manifest.requires + ' 或更新版本，请先更新客户端')
      const target = process.platform + '-' + process.arch as ServerTarget, programs = Object.entries(manifest?.server?.run ?? {}).filter(([, path]) => files.has(path)).map(([on]) => serverTargets[on as ServerTarget])
      if (programs.length && !files.has(manifest!.server!.run[target] ?? '')) problems.push(`server：没有能在这台电脑上运行的程序（${serverTargets[target] ?? target}），这个包只支持 ${programs.join('、')}`)
      for (const [field, what] of [['projects', '新的项目类型'], ['server', '本机程序']] as const) if (manifest?.[field] && scope === 'project') problems.push(`${field}：随项目共享的插件不能带来${what}，请安装到「${this.own}」，或在单独的源码目录里开发`)
      if (manifest?.app && scope === 'project') problems.push('app：独立界面不属于项目，请安装到「' + this.own + '」，或在单独的源码目录里开发')
      if (manifest && !source && manifest.id !== id) problems.push('id：需与文件夹名称 ' + id + ' 一致')
      if (!manifest || problems.length) return { ...base, digest, manifest, state: 'invalid', problems, dev: !!source || this.state.enabled[key]?.dev }
      const permissions = requiredPermissions(manifest), opens = opensOf(manifest), allowed = this.state.enabled[key]
      // One that was enabled before files were part of it: what it opens now is what was agreed to.
      if (allowed && permissions.length && !this.more.grants[key]?.opens) { this.more.grants[key] = { ...this.more.grants[key], data: base.data, opens }; this.adopted = true }
      const more = this.more.grants[key]
      // Agreed to before it was written down: then the content was the same, or it was made here to open them.
      const reach = opens.every((o) => !more?.opens || more.opens.includes(o)) || scope === 'project' && !permissions.length, adds = addsOf(manifest).every((a) => more?.adds?.includes(a))
      // A plugin being written here changes all the time. More permissions, more files it opens, and changed code that
      // may start programs still need an answer: an agent writes that code without being asked about each line.
      const same = allowed?.digest === digest || !!allowed?.dev && (!permissions.includes('process') || !!more?.auto)
      const state = scope === 'builtin' ? this.state.disabled.includes(key) ? 'off' as const : 'on' as const
        : !allowed ? 'off' as const : permissions.every((p) => allowed.permissions.includes(p)) && reach && adds && same ? 'on' as const : 'changed' as const
      return { ...base, digest, manifest, permissions, opens, state, problems: [], dev: !!source || allowed?.dev }
    } catch (error) { return { ...base, state: 'invalid', problems: [(error as Error).message] } }
  }

  /** @param known the user already lets it run from there. Otherwise it is only offered when it says that it is one. */
  private async readSource(source: string, known: boolean): Promise<LoadedPlugin | undefined> {
    // Any project may be opened. Looking through all of it is only worth it for one that is known to be a plugin.
    const dir = await output(source, known)
    if (!dir) return known ? { key: devKey(source), id: basename(source), scope: 'dev', dir: source, source, dev: true, digest: '', data: this.dataName('dev', '', devKey(source)), permissions: [], opens: [], denied: [], state: 'invalid', problems: ['源码目录里还没有 plugin.json。写好或构建出来后会自动显示'] } : undefined
    const raw = await fs.readFile(join(dir, 'plugin.json'), 'utf8').then((text) => JSON.parse(text)).catch(() => undefined)
    // Other applications have a file of this name too.
    if (!known && !(raw?.api === 1 && (raw.app || raw.projects || raw.extends))) return
    return this.read('dev', dir, undefined, { dir: source, id: pluginId.safeParse(raw?.id).success ? raw.id : basename(source) })
  }
  sources() { return this.more.sources }

  /** Later places win, so a project can pin its own version of a plugin. */
  scan(to?: string | null) {
    return this.queue(async () => {
      // Read here: a move to another project may be ahead in the queue.
      const root = to === undefined ? this.root : to, moved = root !== this.root
      this.root = root
      const found = new Map<string, LoadedPlugin>()
      for (const official of this.builtin()) { const p = await this.read('builtin', official.dir, official); found.set(p.key, p) }
      const places: [PluginScope, string | undefined][] = [['user', this.own], ['project', root ? projectPlugins(root) : undefined]]
      for (const [scope, place] of places) {
        if (!place) continue
        const names = await fs.readdir(place, { withFileTypes: true }).catch(() => [])
        for (const item of names) if (item.isDirectory() && !item.name.startsWith('.')) { const p = await this.read(scope, join(place, item.name)); found.set(p.key, p) }
      }
      const here = root && await fs.realpath(root).catch(() => null)
      for (const source of new Set([...this.more.sources, ...(here ? [here] : [])])) { const p = await this.readSource(source, this.more.sources.includes(source)); if (p) found.set(p.key, p) }
      const before = this.plugins
      this.plugins = found
      const sign = (p?: LoadedPlugin) => p && [p.digest, p.state, p.problems.join(), p.update?.version, p.data, p.denied.filter((d) => d !== 'notify')].join()
      const keys = [...new Set([...before.keys(), ...found.keys()])].filter((key) => sign(before.get(key)) !== sign(found.get(key)))
      if (moved || !this.watchers.length) this.rewatch()
      if (this.adopted) { this.adopted = false; await this.save().catch(() => {}) }
      if (keys.length) this.onChange(keys)
      return this.list()
    })
  }
  private rewatch() {
    for (const watcher of this.watchers.splice(0)) watcher.close()
    this.watch([this.own, ...(this.root ? [projectPlugins(this.root)] : [])])
    // Dependencies and sources change all the time. Only what runs, or a build that may make it, is of interest.
    this.watch(this.more.sources, (parts) => !parts.includes('node_modules'))
    // A new watch misses what happens in its first moments, so look once more when it surely runs.
    clearTimeout(this.again)
    this.again = setTimeout(() => void this.scan().catch(() => {}), 1500).unref()
  }
  private watch(places: string[], wanted: (parts: string[]) => boolean = () => true) {
    for (const place of places) {
      try {
        const watcher = watch(place, { recursive: true, persistent: false }, (_, file) => {
          // Hidden folders hold the conversations about a plugin, not the plugin.
          const parts = file?.split(/[/\\]/) ?? []
          if (parts.some((s) => s.startsWith('.')) || !wanted(parts)) return
          clearTimeout(this.timer)
          this.timer = setTimeout(() => void this.scan().catch(() => {}), 250)
        })
        watcher.on('error', () => watcher.close())
        this.watchers.push(watcher)
      } catch { /* The folder does not exist yet. Creating a plugin scans again. */ }
    }
  }

  list(): PluginInfo[] { return [...this.plugins.values()].map(({ digest, data: _, ...info }) => ({ ...info, content: digest.slice(0, 12) })) }
  get(key: string) { return this.plugins.get(key) }
  /** Shown before a plugin is allowed to run, so its picture is checked again and nothing else is handed out. */
  async look(key: string, kind: LookKind) {
    const plugin = this.plugins.get(key), path = kind === 'icon' || kind === 'cover' ? plugin?.manifest?.look?.[kind] : undefined
    if (!plugin || !path) return null
    const file = join(plugin.dir, path)
    // A link put there since the last scan could point anywhere.
    if (await fs.realpath(file) !== join(await fs.realpath(plugin.dir), path) || (await fs.stat(file)).size > lookLimits[kind]) return null
    const bytes = await fs.readFile(file)
    return isLook(path, bytes) ? bytes : null
  }
  /** Everything the user lets run. An installed plugin and its source run side by side. */
  running(): ActivePlugin[] { return [...this.plugins.values()].filter((p): p is ActivePlugin => p.state === 'on' && !!p.manifest).map(granted) }
  /** Enabled plugins, the most specific place first. A disabled copy does not hide an enabled one. */
  active(wanted: (plugin: ActivePlugin) => boolean = () => true): ActivePlugin[] {
    const order: PluginScope[] = ['project', 'dev', 'user', 'builtin'], ids = new Set<string>()
    return this.running().filter(wanted)
      .sort((a, b) => order.indexOf(a.scope) - order.indexOf(b.scope))
      .filter((p) => !ids.has(p.id) && ids.add(p.id))
  }

  /** @param seen the permissions shown to the user, and the files it opens. Agreement covers exactly those. */
  async enable(key: string, on: boolean, seen: string[] = [], { opens, auto }: { opens?: string[]; auto?: boolean } = {}) {
    await this.scan()
    const plugin = this.plugins.get(key)
    if (!plugin) throw Error('插件不存在，请刷新')
    if (plugin.source && !on) return this.unlink(plugin.source)
    if (on && plugin.state === 'invalid') throw Error('插件有问题，暂时不能启用')
    if (on && plugin.scope !== 'builtin' && !plugin.permissions.every((p) => seen.includes(p))) throw Error('插件权限已变化，请重新确认')
    if (on && (opens || plugin.source) && !plugin.opens.every((o) => opens?.includes(o))) throw Error('插件会打开的文件已变化，请重新确认')
    await this.queue(async () => {
      if (plugin.scope === 'builtin') this.state.disabled = [...this.state.disabled.filter((k) => k !== key), ...(on ? [] : [key])]
      else {
        // Its data stays its own while it is off.
        this.more.grants[key] = { ...this.more.grants[key], data: plugin.data, ...(on && { opens: plugin.opens, adds: addsOf(plugin.manifest!), auto: !!plugin.dev && !!auto }) }
        if (on) this.state.enabled[key] = { permissions: plugin.permissions, digest: plugin.digest, ...(plugin.dev && { dev: true }) }
        else delete this.state.enabled[key]
      }
      if (plugin.source && !this.more.sources.includes(plugin.source)) this.more.sources.push(plugin.source)
      await this.save()
    })
    if (plugin.source) this.rewatch()
    return this.scan()
  }
  /** Switches one thing off or on again. It holds until the user changes it, also while the plugin is off and after updates. */
  async permit(key: string, point: PluginPoint, on: boolean) {
    const plugin = this.plugins.get(key)
    if (!plugin) throw Error('插件不存在，请刷新')
    if (!pointsOf(plugin.manifest).includes(point)) throw Error('插件没有申请这项权限')
    await this.queue(async () => {
      this.more.grants[key] = { ...this.more.grants[key], denied: [...this.denied(key).filter((p) => p !== point), ...(on ? [] : [point])] }
      await this.save()
    })
    return this.scan()
  }
  /** Where a plugin keeps what it stores with another one. The same for everybody who uses it. */
  lent(key: string, id: string) { return this.more.grants[key]?.uses?.[id] }
  lend(key: string, id: string, project: string) {
    return this.queue(async () => {
      this.more.grants[key] = { ...this.more.grants[key], uses: { ...this.more.grants[key]?.uses, [id]: project } }
      await this.save()
    })
  }
  /** A folder the user chose. It is listed from now on, and runs once they agreed to what it wants. */
  async link(source: string) {
    source = await fs.realpath(source)
    if (!(await fs.stat(source)).isDirectory()) throw Error('请选择文件夹')
    if (source === await fs.realpath(homedir()) || dirname(source) === source) throw Error('请选择插件自己的文件夹')
    if (source === this.own || dirname(source) === this.own) throw Error('这里是安装目录，请选择源码所在的文件夹')
    await this.queue(async () => { if (!this.more.sources.includes(source)) this.more.sources.push(source); await this.save() })
    this.rewatch()
    await this.scan()
    return devKey(source)
  }
  /** Its source stays where it is. */
  private async unlink(source: string) {
    await this.queue(async () => { this.more.sources = this.more.sources.filter((s) => s !== source); delete this.state.enabled[devKey(source)]; delete this.more.grants[devKey(source)]; await this.save() })
    this.rewatch()
    return this.scan()
  }
  /** Permissions of our plugins, agreed to when they were installed or when an update asked for more. */
  agreed(id: string) { return this.state.enabled['builtin:' + id]?.permissions ?? [] }
  private grantOwn(id: string, permissions: string[]) { this.state.enabled['builtin:' + id] = { permissions: [...new Set([...this.agreed(id), ...permissions])], digest: '' } }
  agree(id: string, permissions: string[]) { return this.queue(async () => { this.grantOwn(id, permissions); await this.save() }) }
  hasOwn(id: string) { return !!this.more.own?.includes(id) }
  /** Installed by the user, so it is on, whatever was chosen before it was removed. */
  takeOwn(id: string, permissions: string[]) {
    return this.queue(async () => {
      this.more.own = [...(this.more.own ?? []).filter((o) => o !== id), id]
      this.grantOwn(id, permissions)
      this.state.disabled = this.state.disabled.filter((k) => k !== 'builtin:' + id)
      await this.save()
    })
  }
  /** What was agreed to ends with it. Its data stays where it is, for when it is installed again. */
  dropOwn(id: string) {
    return this.queue(async () => {
      const key = 'builtin:' + id
      this.more.own = this.more.own?.filter((o) => o !== id)
      delete this.state.enabled[key]
      delete this.more.grants[key]
      this.state.disabled = this.state.disabled.filter((k) => k !== key)
      await this.save()
    })
  }
  /**
   * The first start of a version that does not bring our plugins any more. Whoever used one before keeps it, with its
   * data and as it was, on or off: the files follow when they can be fetched. A new profile begins with none.
   */
  adoptOwn(plugins: { id: string; had: string[]; drawn?: boolean }[]) {
    return this.queue(async () => {
      if (this.more.own) return
      const there = (path: string) => fs.access(join(this.userData, path)).then(() => true, () => false)
      const drawn = (await fs.readdir(join(this.userData, 'thumbs')).catch(() => [] as string[])).some((name) => name.startsWith('plugin-')), own: string[] = []
      for (const plugin of plugins) {
        const key = 'builtin:' + plugin.id
        if (!(this.state.enabled[key] || this.more.grants[key] || plugin.drawn && drawn || await there('plugin-data/' + plugin.id) || await there('plugin-activity/builtin-' + plugin.id + '.json'))) continue
        own.push(plugin.id)
        this.grantOwn(plugin.id, plugin.had)
      }
      this.more.own = own
      await this.save()
    })
  }
  /** Written on this computer, so edits do not ask again. It starts without any permission. */
  /** @param adds the points of other plugins it was asked to add something to */
  async develop(id: string, files: Record<string, string>, source?: { place: string; name: string; adds?: string[] }) {
    if (!this.root && !source) throw Error('请先打开项目')
    pluginId.parse(id)
    if (source) await fs.mkdir(source.place, { recursive: true })
    // Any name will do for a source folder. Only what is installed goes by the id.
    const dir = source ? await freeName(await fs.realpath(source.place), source.name) : join(projectPlugins(this.root!), id)
    await fs.mkdir(dirname(dir), { recursive: true })
    await fs.mkdir(dir)
    for (const [path, text] of Object.entries(files)) {
      await fs.mkdir(dirname(join(dir, path)), { recursive: true })
      await fs.writeFile(join(dir, path), text, { flag: 'wx' })
    }
    const key = source ? devKey(dir) : this.key('project', id)
    await this.queue(async () => { this.state.enabled[key] = { permissions: source?.adds ? ['extends'] : [], digest: '', dev: true }; this.more.grants[key] = { data: key.replaceAll(':', '.'), ...(source && { opens: [] }), ...(source?.adds && { adds: source.adds }) }; if (source) this.more.sources.push(dir); await this.save() })
    this.rewatch()
    await this.scan()
    return this.plugins.get(key)!
  }
  /**
   * Puts a copy of what runs now where plugins of the user are. It replaces the one that was there, whose data stays.
   * The user agreed to these permissions while it was written, and to this content by asking for it.
   */
  async install(key: string) {
    await this.scan()
    const plugin = this.plugins.get(key)
    if (!plugin?.source || plugin.state !== 'on') throw Error('开发版能正常运行后才能安装')
    return this.put(plugin.id, key, plugin.dir, { ...plugin, adds: addsOf(plugin.manifest!) })
  }
  /**
   * A copy of exactly these files becomes the installed plugin, with the rights the user agreed to for them.
   * @param from where it comes from. Installed from there again, it finds the data it had.
   */
  put(id: string, from: string, dir: string, { digest, permissions, opens, adds = [], denied = [] }: { digest: string; permissions: PluginPermission[]; opens: string[]; adds?: string[]; denied?: PluginPoint[] }) {
    return this.queue(async () => {
      const fresh = join(this.own, '.new-' + randomUUID()), old = join(this.own, '.old-' + randomUUID()), to = join(this.own, id), target = 'user:' + id
      try {
        await copyExact(dir, fresh, digest)
        // Whole or not at all: what was there is only gone once the new one is in place.
        const had = await fs.rename(to, old).then(() => true, (error) => { if (error.code === 'ENOENT') return false; throw error })
        try { await fs.rename(fresh, to) } catch (error) { if (had) await fs.rename(old, to); throw error }
        const before = this.state.enabled[target] || this.more.grants[target]?.data ? this.dataName('user', id, target) : undefined, kept = this.more.kept[from]
        // Removed and installed again from the same source: it finds what it had.
        if (!before && kept) { delete this.more.kept[from]; await fs.rename(join(this.userData, 'plugin-data', kept), join(this.userData, 'plugin-data', 'user.' + id)).catch(() => {}) }
        // One that is switched off stays off through an update.
        const off = had && this.more.grants[target]?.from === from && !this.state.enabled[target] && from.startsWith('offer:')
        this.more.grants[target] = { data: before ?? 'user.' + id, opens, adds, from, denied: [...new Set([...this.denied(target), ...denied])] }
        if (!off) this.state.enabled[target] = { permissions, digest }
        await this.save()
      } finally { for (const dir of [fresh, old]) await fs.rm(dir, { recursive: true, force: true }).catch(() => {}) }
      return target
    })
  }
  /** Its folder is gone, so what was agreed to must not hold for a new one with the same name. */
  async forget(key: string) {
    await this.queue(async () => {
      // Its data is put aside as well. Whoever gets the name next begins with nothing.
      const { data, from } = this.more.grants[key] ?? {}, place = join(this.userData, 'plugin-data')
      if (data && !this.ours.includes(data)) {
        const aside = data + '.removed-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14)
        if (await fs.rename(join(place, data), join(place, aside)).then(() => true, () => false) && from) this.more.kept[from] = aside
      }
      delete this.state.enabled[key]
      delete this.more.grants[key]
      await this.save()
    })
    return this.scan()
  }
  isPlain(path: string) { return this.state.plain.includes(path) }
  async setPlain(path: string, plain: boolean) {
    await this.queue(async () => {
      this.state.plain = [...this.state.plain.filter((p) => p !== path), ...(plain ? [path] : [])].slice(-2000)
      await this.save()
    })
  }
  dispose() { clearTimeout(this.timer); clearTimeout(this.again); for (const watcher of this.watchers.splice(0)) watcher.close() }
}
