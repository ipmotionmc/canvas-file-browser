import { createReadStream, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { lintManifest, opensOf, requiredPermissions, type PluginOffer, type PluginPermission } from '@core/plugins'
import { newer } from '@core/macRelease'
import { atomicFile } from '../projectStorage'
import { extractTgz } from '../runtime/tar'
import { Arrivals } from './arrivals'
import { archiveName, catalogName, expect, pluginOrigin, usable, verifyCatalog, type PluginCatalog, type Shown, type UsableRelease } from './catalog'
import { contents, type Contents, type OfficialPlugin } from './store'

/** One of our plugins, with what is shown of it before it is here. */
export interface OwnPlugin {
  id: string; name: string; about: string; color: string
  /** What it was allowed to do when it still came with the application. Whoever had it is not asked about that again. */
  had: PluginPermission[]
  /** It keeps nothing of its own, so pictures drawn by plugins are the only trace of having used it. */
  drawn?: true
}
export interface CloudOptions {
  /** The version of the application, which decides what it can run. */
  app: string
  publicKey: string
  origin?: string
  plugins?: OwnPlugin[]
}
/** What the user has of ours, and what they agreed to. */
export interface CloudHost {
  /** Installed, also while its files are still on the way. */
  has(id: string): boolean
  agreed(id: string): string[]
  take(id: string, permissions: PluginPermission[]): Promise<void>
  /** Something else may be the best version now. */
  changed(): void
  /** For lists that show what can be installed. */
  told(): void
}

/**
 * Our plugins, installed on request and kept up to date in the background. It only decides which folder a plugin runs
 * from. That folder holds exactly the files a list signed by us names, which is what the rights of our own plugins rest
 * on: neither a name nor anything a plugin says about itself leads here.
 */
export class PluginCloud {
  private catalog?: PluginCatalog
  /** Unpacked versions whose files are exactly what the signed list says. */
  private ready = new Map<string, Contents>()
  /** Archives that arrived whole but cannot be used here. Trying again would only download them again. */
  private useless = new Set<string>()
  private loads = new Map<string, Promise<void>>()
  private arrivals = new Arrivals(() => this.host.told())
  private problems = new Map<string, string>()
  private stop = new AbortController()
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  constructor(private folder: string, private options: CloudOptions, private own: OwnPlugin[], private host: CloudHost) {}

  private dir = (id: string, version: string) => join(this.folder, id, version)
  private mine = () => this.own.filter(({ id }) => this.host.has(id))
  /** Permissions the user has not seen yet. */
  private extra(id: string, release: UsableRelease) {
    const agreed = this.host.agreed(id)
    return release.permissions.filter((p) => !agreed.includes(p))
  }
  private releases = (id: string) => usable(this.catalog?.plugins[id] ?? [], this.options.app)
  /** The version to have: the newest one that needs no permission the user has not seen. */
  private wanted = (id: string) => this.releases(id).find((r) => !this.extra(id, r).length)
  private current = (id: string) => this.releases(id).find((r) => !this.extra(id, r).length && this.ready.has(this.dir(id, r.version)))

  /** Where every installed plugin runs from right now. Looks at nothing on disk. */
  choose(): OfficialPlugin[] {
    return this.mine().flatMap(({ id }) => {
      const release = this.current(id), newest = this.releases(id)[0], extra = newest ? this.extra(id, newest) : []
      if (!release) return []
      const dir = this.dir(id, release.version)
      return [{ id, dir, contents: this.ready.get(dir), ...(extra.length && { update: { version: newest.version, permissions: extra } }) }]
    })
  }
  list(): PluginOffer[] {
    return this.own.map(({ id, name, about, color }) => {
      const to = this.releases(id)[0], installed = this.host.has(id) && !!this.current(id)
      return {
        id, name, about, color, official: true, installed, ...(this.host.has(id) && !installed && { pending: true as const }), progress: this.arrivals.get(id), problem: this.problems.get(id),
        ...(to ? { version: to.version, size: to.size, permissions: to.permissions, opens: to.opens }
          : { unavailable: this.catalog?.plugins[id]?.some((r) => newer(r.app, this.options.app)) ? 'update' as const : 'offline' as const }),
      }
    })
  }

  /** Reads what earlier runs left here. Files that are not exactly the published ones are not used. */
  async start() {
    try { this.catalog = verifyCatalog(JSON.parse(await fs.readFile(join(this.folder, catalogName), 'utf8')), this.options.publicKey) } catch { /* Nothing yet, or not ours. */ }
    await Promise.all(this.mine().map(async ({ id }) => {
      const versions = new Set(await fs.readdir(join(this.folder, id)).catch(() => [] as string[]))
      // The first good one is enough. Older ones are only looked at when it is not.
      for (const release of this.releases(id)) {
        if (!versions.has(release.version) || this.extra(id, release).length) continue
        const dir = this.dir(id, release.version), found = await contents(dir).catch(() => null)
        if (found?.digest !== release.content) continue
        this.ready.set(dir, found)
        break
      }
    }))
  }
  /** Nothing is opened yet, so what is not used can go. Later it could be under an open page. */
  async tidy() {
    const used = new Set(this.choose().map((p) => p.dir))
    for (const id of await fs.readdir(this.folder).catch(() => [] as string[])) {
      if (id === catalogName) continue
      const versions = await fs.readdir(join(this.folder, id)).catch(() => [] as string[])
      for (const version of versions) if (!used.has(this.dir(id, version))) await fs.rm(this.dir(id, version), { recursive: true, force: true }).catch(() => {})
      if (!this.host.has(id)) await fs.rm(join(this.folder, id), { recursive: true, force: true }).catch(() => {})
    }
  }

  /** After the application settles, and then every few hours. What the user has and is not here is not kept waiting. */
  schedule(every = 6 * 3600_000, first = 30_000, again = 5 * 60_000) {
    const missing = () => this.mine().some(({ id }) => !this.current(id))
    const next = (wait: number) => { this.timer = setTimeout(() => { void this.refresh().finally(() => { if (!this.stop.signal.aborted) next(missing() ? again : every) }) }, wait).unref() }
    next(missing() ? 0 : first)
  }
  dispose() { clearTimeout(this.timer); this.stop.abort() }

  /** Reads the list and fetches what is missing. What cannot be fetched stays as it was. */
  refresh() {
    return this.running ??= (async () => {
      await this.read()
      this.host.told()
      for (const { id } of this.mine()) await this.update(id).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins]', id, error instanceof Error ? error.message : error) })
    })().finally(() => { this.running = undefined })
  }
  /** The best version the user agreed to, also right after they agreed to more. */
  async update(id: string) {
    const release = this.wanted(id)
    if (release) await this.fetch(id, release)
  }
  /** @param seen what the user was shown. Something else is not installed. */
  async install(id: string, seen: Shown) {
    if (!this.catalog) await this.refresh()
    const to = this.releases(id)[0]
    if (!to) throw Error('暂时无法安装，请检查网络后重试')
    expect(to, seen)
    await this.fetch(id, to)
    await this.host.take(id, to.permissions)
    this.host.changed()
    this.host.told()
  }
  /** Only the files. What it has stored lies elsewhere and is not touched. */
  async remove(id: string) {
    for (const dir of [...this.ready.keys()]) if (dirname(dir) === join(this.folder, id)) this.ready.delete(dir)
    // Whatever cannot go now goes at the next start.
    await fs.rm(join(this.folder, id), { recursive: true, force: true }).catch(() => {})
    this.host.told()
  }

  private async read() {
    try {
      const response = await fetch(new URL(catalogName + '?t=' + Math.floor(Date.now() / 60_000), this.options.origin ?? pluginOrigin), {
        signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(15_000)]), redirect: 'error', cache: 'no-store', credentials: 'omit',
      })
      // Nothing was published yet.
      if (response.status === 404) return
      if (!response.ok) throw Error('HTTP ' + response.status)
      const text = await response.text()
      if (text.length > 1024 * 1024) throw Error('Plugin list is too large')
      const next = verifyCatalog(JSON.parse(text), this.options.publicKey)
      if (next.serial <= (this.catalog?.serial ?? 0)) return
      this.catalog = next
      await fs.mkdir(this.folder, { recursive: true })
      await atomicFile(join(this.folder, catalogName), text)
      // A version may have been taken back.
      this.host.changed()
    } catch (error) { if (!this.stop.signal.aborted) console.warn('[plugins] list', error instanceof Error ? error.message : error) }
  }
  /** Once, however many ask for it. */
  private async fetch(id: string, release: UsableRelease) {
    const dir = this.dir(id, release.version)
    if (this.ready.has(dir)) return
    if (this.useless.has(release.sha256)) throw Error('下载的插件与清单不符')
    let load = this.loads.get(dir)
    if (!load) {
      this.problems.delete(id)
      this.arrivals.expect(id, release.size)
      load = this.bring(id, release, dir).catch((error) => { if (!this.stop.signal.aborted) this.problems.set(id, error instanceof Error ? error.message : String(error)); throw error })
        .finally(() => { this.loads.delete(dir); this.arrivals.over(id) })
      this.loads.set(dir, load)
    }
    await load
  }
  private async bring(id: string, release: UsableRelease, dir: string) {
    const name = randomUUID(), archive = join(this.folder, id, '.download-' + name), unpacked = join(this.folder, id, '.unpack-' + name)
    try {
      await fs.mkdir(unpacked, { recursive: true })
      await this.arrivals.fetch(id, this.options.origin ?? pluginOrigin, { file: archiveName(id, release.version), size: release.size, sha256: release.sha256 }, archive, this.stop.signal)
      let found: Contents
      try { found = await this.inspect(id, release, archive, unpacked) } catch (error) { this.useless.add(release.sha256); throw error }
      this.stop.signal.throwIfAborted()
      await fs.rm(dir, { recursive: true, force: true })
      await fs.rename(unpacked, dir)
      this.ready.set(dir, found)
      this.host.changed()
    } finally {
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpacked, { recursive: true, force: true }).catch(() => {})
    }
  }
  private async inspect(id: string, release: UsableRelease, archive: string, unpacked: string) {
    await extractTgz(createReadStream(archive), unpacked, id + '/', () => false)
    const found = await contents(unpacked)
    if (found.digest !== release.content) throw Error('下载的插件与清单不符')
    const { manifest, problems } = lintManifest(JSON.parse(await fs.readFile(join(unpacked, 'plugin.json'), 'utf8')), (path) => found.files.has(path))
    if (!manifest || problems.length) throw Error(problems.join('；'))
    // What the user was shown comes from the list, so it must be all that the plugin asks for.
    if (manifest.id !== id || manifest.version !== release.version || requiredPermissions(manifest).some((p) => !release.permissions.includes(p)) || opensOf(manifest).some((o) => !release.opens.includes(o))) throw Error('下载的插件与清单不符')
    return found
  }
}
