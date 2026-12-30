import { watch, promises as fs, type FSWatcher } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { isLook, lintManifest, lookLimits, platformNames, pluginId, requiredPermissions, type LookKind, type PluginInfo, type PluginManifest, type PluginPermission, type PluginScope } from '@core/plugins'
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
export interface LoadedPlugin extends PluginInfo { digest: string }
export type ActivePlugin = LoadedPlugin & { manifest: PluginManifest }

export interface Contents { digest: string; files: Set<string> }
/** Where a plugin of ours runs from: the copy in the application, or a newer one from the cloud. Both are trusted alike. */
export interface OfficialPlugin { id: string; dir: string; contents?: Contents; update?: PluginInfo['update'] }

/** Regular files only: a link could point at anything on this computer. */
export async function contents(dir: string): Promise<Contents> {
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
        if (files.length > MAX_FILES || bytes > MAX_BYTES) throw Error('插件过大，最多 2000 个文件、100 MB')
      } else throw Error('插件不能包含链接：' + relative(dir, path))
    }
  }
  await walk(dir)
  const hash = createHash('sha256')
  for (const file of files) hash.update(relative(dir, file).split(sep).join('/') + '\0').update(createHash('sha256').update(await fs.readFile(file)).digest())
  return { digest: hash.digest('hex'), files: new Set(files.map((f) => relative(dir, f).split(sep).join('/'))) }
}

/** Finds plugins and remembers which ones the user allowed. Nothing in a project can enable itself. */
export class PluginStore {
  private plugins = new Map<string, LoadedPlugin>()
  private state: z.infer<typeof saved> = { version: 1, enabled: {}, disabled: [], plain: [] }
  private shipped = new Map<string, Promise<Contents>>()
  private watchers: FSWatcher[] = []
  private timer?: NodeJS.Timeout
  private root: string | null = null
  private file: string
  private tail: Promise<unknown> = Promise.resolve()
  /** Plugins of the user. A folder that appears here is found at once, and runs after the user agreed. */
  own: string
  constructor(readonly userData: string, private builtin: () => OfficialPlugin[], private onChange: (keys: string[]) => void) { this.file = join(userData, 'plugins.json'); this.own = join(userData, 'plugins') }

  async start() {
    await fs.mkdir(this.own, { recursive: true, mode: 0o700 })
    this.own = await fs.realpath(this.own)
    try { this.state = saved.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Plugin choices could not be read, all are off', error) }
  }
  private queue<T>(work: () => Promise<T>) { const run = this.tail.then(work, work); this.tail = run.catch(() => {}); return run }
  private save() { return fs.mkdir(this.userData, { recursive: true }).then(() => atomicFile(this.file, JSON.stringify(this.state, null, 2))) }

  private key = (scope: PluginScope, id: string) => scope === 'project' ? 'project:' + createHash('sha256').update(this.root!).digest('hex').slice(0, 16) + ':' + id : scope + ':' + id
  private async read(scope: PluginScope, dir: string, official?: OfficialPlugin): Promise<LoadedPlugin> {
    const id = official?.id ?? basename(dir), key = this.key(scope, id)
    const base = { key, id, scope, dir, digest: '', permissions: [] as PluginPermission[], ...(official?.update && { update: official.update }) }
    if (!pluginId.safeParse(id).success) return { ...base, state: 'invalid', problems: ['文件夹名称需与插件编号一致，只用小写字母、数字和短横线'] }
    try {
      // Ours was unpacked or checked against its signed digest at the start and stays as it is.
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
      if (manifest?.app && scope === 'project') problems.push('app：独立界面不属于项目，请把插件放到「' + this.own + '」')
      if (manifest && manifest.id !== id) problems.push('id：需与文件夹名称 ' + id + ' 一致')
      if (!manifest || problems.length) return { ...base, digest, manifest, state: 'invalid', problems, dev: this.state.enabled[key]?.dev }
      const permissions = requiredPermissions(manifest), allowed = this.state.enabled[key]
      const state = scope === 'builtin' ? this.state.disabled.includes(key) ? 'off' as const : 'on' as const
        : !allowed ? 'off' as const
          // A plugin being written here changes all the time. New permissions still need an answer.
          : permissions.every((p) => allowed.permissions.includes(p)) && (allowed.dev || allowed.digest === digest) ? 'on' as const : 'changed' as const
      return { ...base, digest, manifest, permissions, state, problems: [], dev: allowed?.dev }
    } catch (error) { return { ...base, state: 'invalid', problems: [(error as Error).message] } }
  }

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
      const before = this.plugins
      this.plugins = found
      const sign = (p?: LoadedPlugin) => p && [p.digest, p.state, p.problems.join(), p.update?.version].join()
      const keys = [...new Set([...before.keys(), ...found.keys()])].filter((key) => sign(before.get(key)) !== sign(found.get(key)))
      if (moved || !this.watchers.length) this.watch(places.flatMap(([, place]) => place ?? []))
      if (keys.length) this.onChange(keys)
      return this.list()
    })
  }
  private watch(places: string[]) {
    for (const watcher of this.watchers.splice(0)) watcher.close()
    for (const place of places) {
      try {
        const watcher = watch(place, { recursive: true, persistent: false }, (_, file) => {
          // Hidden folders hold the conversations about a plugin, not the plugin.
          if (file?.split(/[/\\]/).some((s) => s.startsWith('.'))) return
          clearTimeout(this.timer)
          this.timer = setTimeout(() => void this.scan().catch(() => {}), 250)
        })
        watcher.on('error', () => watcher.close())
        this.watchers.push(watcher)
      } catch { /* The folder does not exist yet. Creating a plugin scans again. */ }
    }
  }
  private rewatch() { this.watch([this.own, ...(this.root ? [projectPlugins(this.root)] : [])]) }

  list(): PluginInfo[] { return [...this.plugins.values()].map(({ digest: _, ...info }) => info) }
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
  /** Enabled plugins, the most specific place first. A disabled copy does not hide an enabled one. */
  active(): ActivePlugin[] {
    const order: PluginScope[] = ['project', 'user', 'builtin'], ids = new Set<string>()
    return [...this.plugins.values()].filter((p): p is ActivePlugin => p.state === 'on' && !!p.manifest)
      .sort((a, b) => order.indexOf(a.scope) - order.indexOf(b.scope))
      .filter((p) => !ids.has(p.id) && ids.add(p.id))
  }

  /** @param seen the permissions shown to the user. Agreement covers exactly those. */
  async enable(key: string, on: boolean, seen: string[] = []) {
    await this.scan()
    const plugin = this.plugins.get(key)
    if (!plugin) throw Error('插件不存在，请刷新')
    if (on && plugin.state === 'invalid') throw Error('插件有问题，暂时不能启用')
    if (on && plugin.scope !== 'builtin' && !plugin.permissions.every((p) => seen.includes(p))) throw Error('插件权限已变化，请重新确认')
    await this.queue(async () => {
      if (plugin.scope === 'builtin') this.state.disabled = [...this.state.disabled.filter((k) => k !== key), ...(on ? [] : [key])]
      else if (on) this.state.enabled[key] = { permissions: plugin.permissions, digest: plugin.digest, ...(plugin.dev && { dev: true }) }
      else delete this.state.enabled[key]
      await this.save()
    })
    return this.scan()
  }
  /** Permissions of our plugins beyond those of the copy in the application, agreed to when an update asked for them. */
  agreed(id: string) { return this.state.enabled['builtin:' + id]?.permissions ?? [] }
  agree(id: string, permissions: string[]) {
    return this.queue(async () => {
      this.state.enabled['builtin:' + id] = { permissions: [...new Set([...this.agreed(id), ...permissions])], digest: '' }
      await this.save()
    })
  }
  /** Written on this computer, so edits do not ask again. It starts without any permission. */
  async develop(id: string, files: Record<string, string>, scope: 'project' | 'user' = 'project') {
    if (!this.root && scope === 'project') throw Error('请先打开项目')
    pluginId.parse(id)
    const dir = join(scope === 'user' ? this.own : projectPlugins(this.root!), id)
    await fs.mkdir(dirname(dir), { recursive: true })
    await fs.mkdir(dir)
    for (const [path, text] of Object.entries(files)) {
      await fs.mkdir(dirname(join(dir, path)), { recursive: true })
      await fs.writeFile(join(dir, path), text, { flag: 'wx' })
    }
    const key = this.key(scope, id)
    await this.queue(async () => { this.state.enabled[key] = { permissions: [], digest: '', dev: true }; await this.save() })
    this.rewatch()
    await this.scan()
    return this.plugins.get(key)!
  }
  /** Its folder is gone, so what was agreed to must not hold for a new one with the same name. */
  async forget(key: string) {
    await this.queue(async () => { delete this.state.enabled[key]; await this.save() })
    return this.scan()
  }
  isPlain(path: string) { return this.state.plain.includes(path) }
  async setPlain(path: string, plain: boolean) {
    await this.queue(async () => {
      this.state.plain = [...this.state.plain.filter((p) => p !== path), ...(plain ? [path] : [])].slice(-2000)
      await this.save()
    })
  }
  dispose() { clearTimeout(this.timer); for (const watcher of this.watchers.splice(0)) watcher.close() }
}
