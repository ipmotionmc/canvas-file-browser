import { createReadStream, promises as fs } from 'node:fs'
import { randomUUID, verify } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lintManifest, opensOf, permissionLabels, requiredPermissions, type PluginOffer, type PluginPermission } from '@core/plugins'
import { newer } from '@core/macRelease'
import { atomicFile } from '../projectStorage'
import { download } from '../runtime/download'
import { extractTgz } from '../runtime/tar'
import { MAX_ARCHIVE } from './catalog'
import { contents } from './store'

/**
 * A plugin that is made in a repository of its own and published from there. Its key can sign nothing but this one
 * plugin. It is installed when the user asks for it, and then runs like any other plugin of the user.
 */
export interface Offered { id: string; name: string; about: string; color: string; /** An SVG. Its own icon comes with it, this one is for before. */ icon?: string; origin: string; publicKey: string }

const version = z.string().max(20).regex(/^\d+\.\d+\.\d+$/), digest = z.string().regex(/^[a-f0-9]{64}$/)
const release = z.object({
  version, app: version, permissions: z.string().max(40).array().max(20), opens: z.string().max(200).array().max(100),
  platforms: z.record(z.string().regex(/^[a-z0-9]+-[a-z0-9]+$/), z.object({ size: z.number().int().min(1).max(MAX_ARCHIVE), sha256: digest, content: digest })),
})
const catalog = z.object({ kind: z.literal('bohu-plugin'), id: z.string(), serial: z.number().int().min(1), releases: release.array().max(50) })
  .refine((c) => c.releases.every((r, i) => !i || newer(c.releases[i - 1].version, r.version)), 'order')
type Release = Omit<z.infer<typeof release>, 'permissions'> & { permissions: PluginPermission[] }
type Catalog = z.infer<typeof catalog>

export function verifyOffer(value: unknown, id: string, publicKey: string): Catalog {
  const { signature, ...rest } = (value ?? {}) as { signature?: unknown }
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(rest)), publicKey, Buffer.from(signature, 'base64'))) throw Error('Invalid signature')
  const parsed = catalog.parse(rest)
  if (parsed.id !== id) throw Error('The list is about another plugin')
  return parsed
}

/** What is installed under this id, and how a new version gets there. */
export interface OfferHost {
  installed(id: string): { version?: string; /** It came from here, so it is kept up to date from here. */ ours: boolean; permissions: string[]; opens: string[] } | undefined
  /** A page of it is open and may hold work. */
  busy(id: string): boolean
  place(id: string, dir: string, release: { digest: string; permissions: PluginPermission[]; opens: string[] }): Promise<void>
  changed(): void
}

export class PluginOffers {
  private lists = new Map<string, Catalog>()
  private working = new Map<string, number>()
  private problems = new Map<string, string>()
  private stop = new AbortController()
  private timer?: NodeJS.Timeout
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private folder: string, private offered: Offered[], private app: string, private host: OfferHost, private platform = process.platform + '-' + process.arch) {}

  private best(id: string) {
    return this.lists.get(id)?.releases.find((r): r is Release => !newer(r.app, this.app) && !!r.platforms[this.platform] && r.permissions.every((p) => Object.hasOwn(permissionLabels, p)))
  }
  /** The version that should be there instead: a newer one, or the one before when what is here was taken back. */
  private next(id: string) {
    const here = this.host.installed(id), to = this.best(id)
    if (!here?.ours || !to || !here.version || here.version === to.version) return
    return newer(to.version, here.version) || !this.lists.get(id)!.releases.some((r) => r.version === here.version) ? to : undefined
  }
  private extra(id: string, to: Release) {
    const here = this.host.installed(id)
    return { permissions: to.permissions.filter((p) => !here?.permissions.includes(p)), opens: to.opens.filter((o) => !here?.opens.includes(o)) }
  }
  list(): PluginOffer[] {
    return this.offered.map(({ id, name, about, color, icon }) => {
      const here = this.host.installed(id), to = this.best(id), next = this.next(id), more = next && this.extra(id, next), known = this.lists.get(id)
      return {
        id, name, about, color, ...(icon && { icon }), installed: !!here, progress: this.working.get(id), problem: this.problems.get(id),
        ...(to ? { version: to.version, size: to.platforms[this.platform].size, permissions: to.permissions, opens: to.opens }
          : { unavailable: !known ? 'offline' as const : known.releases.some((r) => newer(r.app, this.app)) ? 'update' as const : 'platform' as const }),
        ...(more && (more.permissions.length || more.opens.length) && { asks: { version: next.version, ...more } }),
      }
    })
  }

  async start() {
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 })
    // What a download left behind when the client ended.
    for (const name of await fs.readdir(this.folder)) if (name.startsWith('.')) await fs.rm(join(this.folder, name), { recursive: true, force: true }).catch(() => {})
    for (const { id, publicKey } of this.offered) try { this.lists.set(id, verifyOffer(JSON.parse(await fs.readFile(join(this.folder, id + '.json'), 'utf8')), id, publicKey)) } catch { /* Not fetched yet, or not theirs. */ }
  }
  /** Shortly after the start, and then every few hours. */
  schedule(every = 6 * 3600_000, first = 20_000) {
    this.timer = setTimeout(() => { void this.refresh().finally(() => { if (!this.stop.signal.aborted) this.schedule(every, every) }) }, first).unref()
  }
  dispose() { clearTimeout(this.timer); this.stop.abort() }

  async refresh() {
    for (const offered of this.offered) await this.read(offered).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins] list of', offered.id, error instanceof Error ? error.message : error) })
    this.host.changed()
    await this.settle()
  }
  private async read({ id, origin, publicKey }: Offered) {
    const response = await fetch(new URL('index.json?t=' + Math.floor(Date.now() / 60_000), origin), { signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(15_000)]), redirect: 'error', cache: 'no-store', credentials: 'omit' })
    if (!response.ok) throw Error('HTTP ' + response.status)
    const text = await response.text()
    if (text.length > 1024 * 1024) throw Error('The list is too large')
    const next = verifyOffer(JSON.parse(text), id, publicKey)
    if (next.serial <= (this.lists.get(id)?.serial ?? 0)) return
    this.lists.set(id, next)
    await atomicFile(join(this.folder, id + '.json'), text)
  }
  /** Brings what is installed up to date. Not under an open page, and never with more rights than the user knows of. */
  async settle() {
    for (const { id } of this.offered) {
      const to = this.next(id)
      if (!to || this.host.busy(id) || this.working.has(id)) continue
      const more = this.extra(id, to)
      if (more.permissions.length || more.opens.length) continue
      await this.fetch(id, to, () => !this.host.busy(id)).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins]', id, to.version, error instanceof Error ? error.message : error) })
    }
  }
  /** @param seen what the user was shown. Something else is not installed. */
  async install(id: string, seen: { version: string; permissions: string[]; opens: string[] }) {
    if (!this.lists.has(id)) await this.refresh()
    const to = this.best(id)
    if (!to) throw Error('暂时无法安装，请检查网络后重试')
    if (seen?.version !== to.version || !to.permissions.every((p) => seen.permissions?.includes(p)) || !to.opens.every((o) => seen.opens?.includes(o))) throw Error('插件刚刚有了新版本，请重新确认权限')
    if (this.working.has(id)) throw Error('正在安装')
    await this.fetch(id, to, () => true)
  }
  private fetch(id: string, to: Release, wanted: () => boolean) {
    this.working.set(id, 0)
    this.problems.delete(id)
    this.host.changed()
    const run = this.tail.then(() => this.bring(id, to, wanted)).catch((error) => { if (!this.stop.signal.aborted) this.problems.set(id, error instanceof Error ? error.message : String(error)); throw error })
      .finally(() => { this.working.delete(id); this.host.changed() })
    this.tail = run.catch(() => {})
    return run
  }
  private async bring(id: string, to: Release, wanted: () => boolean) {
    const { origin } = this.offered.find((o) => o.id === id)!, pkg = to.platforms[this.platform], name = randomUUID(), archive = join(this.folder, '.download-' + name), unpacked = join(this.folder, '.unpack-' + name)
    try {
      await fs.mkdir(unpacked, { recursive: true })
      let shown = 0
      await download(origin, { file: `${to.version}-${this.platform}.tgz`, size: pkg.size, sha256: pkg.sha256 }, archive, this.stop.signal, (percent) => { if (percent > shown) { this.working.set(id, shown = percent); this.host.changed() } })
      await extractTgz(createReadStream(archive), unpacked, id + '/', () => false)
      const found = await contents(unpacked)
      if (found.digest !== pkg.content) throw Error('下载的插件与清单不符')
      const { manifest, problems } = lintManifest(JSON.parse(await fs.readFile(join(unpacked, 'plugin.json'), 'utf8')), (path) => found.files.has(path))
      if (!manifest || problems.length) throw Error(problems.join('；'))
      // What the user was shown comes from the list, so it must be all that the plugin asks for.
      if (manifest.id !== id || manifest.version !== to.version || requiredPermissions(manifest).some((p) => !to.permissions.includes(p)) || opensOf(manifest).some((o) => !to.opens.includes(o))) throw Error('下载的插件与清单不符')
      this.stop.signal.throwIfAborted()
      if (wanted()) await this.host.place(id, unpacked, { digest: found.digest, permissions: requiredPermissions(manifest), opens: opensOf(manifest) })
    } finally {
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpacked, { recursive: true, force: true }).catch(() => {})
    }
  }
}
