import { createReadStream, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { lintManifest, requiredPermissions, type PluginPermission } from '@core/plugins'
import { atomicFile } from '../projectStorage'
import { download } from '../runtime/download'
import { extractTgz } from '../runtime/tar'
import { archiveName, catalogName, pluginOrigin, usable, verifyCatalog, type PluginCatalog, type UsableRelease } from './catalog'
import { contents, type Contents, type OfficialPlugin } from './store'

export interface CloudOptions {
  /** The version of the application, which decides what it can run. */
  app: string
  publicKey: string
  origin?: string
}
/** The copy that came with the application. It is what runs until something newer is here, and whenever that is unusable. */
export interface ShippedPlugin { id: string; dir: string; version: string; permissions: PluginPermission[]; contents?: Contents }

/**
 * Newer versions of our plugins, fetched in the background. It only decides which folder a plugin runs from;
 * how a plugin is opened, isolated and served does not know about it.
 */
export class PluginCloud {
  private catalog?: PluginCatalog
  /** Unpacked versions whose files are exactly what the signed list says. */
  private ready = new Map<string, Contents>()
  /** Archives that arrived whole but cannot be used here. Trying again would only download them again. */
  private useless = new Set<string>()
  private stop = new AbortController()
  private timer?: NodeJS.Timeout
  private running?: Promise<void>
  /** @param changed something else may be the best version now */
  constructor(private folder: string, private options: CloudOptions, private shipped: ShippedPlugin[], private agreed: (id: string) => string[], private changed: () => void) {}

  private dir = (id: string, version: string) => join(this.folder, id, version)
  /** Permissions the user has not seen yet. */
  private extra(plugin: ShippedPlugin, release: UsableRelease) {
    const agreed = this.agreed(plugin.id)
    return release.permissions.filter((p) => !plugin.permissions.includes(p) && !agreed.includes(p))
  }
  private releases = (plugin: ShippedPlugin) => usable(this.catalog?.plugins[plugin.id] ?? [], this.options.app, plugin.version)
  /** The version to have: the newest one that needs no permission the user has not seen. */
  private wanted = (plugin: ShippedPlugin) => this.releases(plugin).find((r) => !this.extra(plugin, r).length)

  /** Where every plugin runs from right now. Looks at nothing on disk. */
  choose(): OfficialPlugin[] {
    return this.shipped.map((plugin) => {
      const releases = this.releases(plugin), newest = releases[0], extra = newest ? this.extra(plugin, newest) : []
      const release = releases.find((r) => !this.extra(plugin, r).length && this.ready.has(this.dir(plugin.id, r.version)))
      const dir = release ? this.dir(plugin.id, release.version) : plugin.dir
      return { id: plugin.id, dir, contents: this.ready.get(dir) ?? (release ? undefined : plugin.contents), ...(extra.length && { update: { version: newest.version, permissions: extra } }) }
    })
  }

  /** Reads what earlier runs left here. Files that are not exactly the published ones are not used. */
  async start() {
    try { this.catalog = verifyCatalog(JSON.parse(await fs.readFile(join(this.folder, catalogName), 'utf8')), this.options.publicKey) } catch { /* Nothing yet, or not ours: the copies in the application are used. */ }
    await Promise.all(this.shipped.map(async (plugin) => {
      const versions = new Set(await fs.readdir(join(this.folder, plugin.id)).catch(() => [] as string[]))
      // The first good one is enough. Older ones are only looked at when it is not.
      for (const release of this.releases(plugin)) {
        if (!versions.has(release.version) || this.extra(plugin, release).length) continue
        const dir = this.dir(plugin.id, release.version), found = await contents(dir).catch(() => null)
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
      if (!this.shipped.some((p) => p.id === id)) await fs.rm(join(this.folder, id), { recursive: true, force: true }).catch(() => {})
    }
  }

  /** At start, after the application settles, and then every few hours. */
  schedule(every = 6 * 3600_000, first = 30_000) {
    this.timer = setTimeout(() => { void this.refresh().finally(() => { if (!this.stop.signal.aborted) this.schedule(every, every) }) }, first)
    this.timer.unref()
  }
  dispose() { clearTimeout(this.timer); this.stop.abort() }

  /** Reads the list and fetches what is missing. What cannot be fetched stays as it was. */
  refresh() {
    return this.running ??= (async () => {
      await this.read()
      for (const plugin of this.shipped) {
        const release = this.wanted(plugin)
        if (release) await this.install(plugin.id, release).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins]', plugin.id, release.version, error instanceof Error ? error.message : error) })
      }
    })().finally(() => { this.running = undefined })
  }
  /** Right after the user agreed to what a version asks for. */
  async update(id: string) {
    await this.running
    const plugin = this.shipped.find((p) => p.id === id), release = plugin && this.wanted(plugin)
    if (release) await this.install(id, release)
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
      this.changed()
    } catch (error) { if (!this.stop.signal.aborted) console.warn('[plugins] list', error instanceof Error ? error.message : error) }
  }
  private async install(id: string, release: UsableRelease) {
    const dir = this.dir(id, release.version)
    if (this.ready.has(dir) || this.useless.has(release.sha256)) return
    const name = randomUUID(), archive = join(this.folder, id, '.download-' + name), unpacked = join(this.folder, id, '.unpack-' + name)
    try {
      await fs.mkdir(unpacked, { recursive: true })
      await download(this.options.origin ?? pluginOrigin, { file: archiveName(id, release.version), size: release.size, sha256: release.sha256 }, archive, this.stop.signal, () => {})
      let found: Contents
      try { found = await this.inspect(id, release, archive, unpacked) } catch (error) { this.useless.add(release.sha256); throw error }
      this.stop.signal.throwIfAborted()
      await fs.rm(dir, { recursive: true, force: true })
      await fs.rename(unpacked, dir)
      this.ready.set(dir, found)
      this.changed()
    } finally {
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpacked, { recursive: true, force: true }).catch(() => {})
    }
  }
  private async inspect(id: string, release: UsableRelease, archive: string, unpacked: string) {
    await extractTgz(createReadStream(archive), unpacked, id + '/', () => false)
    const found = await contents(unpacked)
    if (found.digest !== release.content) throw Error('Files do not match the list')
    const { manifest, problems } = lintManifest(JSON.parse(await fs.readFile(join(unpacked, 'plugin.json'), 'utf8')), (path) => found.files.has(path))
    if (!manifest || problems.length) throw Error(problems.join('; '))
    if (manifest.id !== id || manifest.version !== release.version || requiredPermissions(manifest).some((p) => !release.permissions.includes(p))) throw Error('Manifest does not match the list')
    return found
  }
}
