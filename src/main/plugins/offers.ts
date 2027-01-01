import { createReadStream, promises as fs } from 'node:fs'
import { randomUUID, verify } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { addsOf, lintManifest, opensOf, permissionLabels, requiredPermissions, type PluginOffer, type PluginPermission } from '@core/plugins'
import { newer } from '@core/macRelease'
import { atomicFile } from '../projectStorage'
import { extractTgz } from '../runtime/tar'
import { Arrivals } from './arrivals'
import { expect, MAX_ARCHIVE, type Shown } from './catalog'
import { directoryName, placed, verifyDirectory } from './directory'
import { contents } from './store'

/**
 * A plugin that is made in a repository of its own and published from there. Its key can sign nothing but this one
 * plugin. It is installed when the user asks for it, and then runs like any other plugin of the user.
 */
export interface Offered { id: string; name: string; about: string; color: string; /** An SVG. Its own icon comes with it, this one is for before. */ icon?: string; origin: string; publicKey: string; /** Points of other plugins it adds something to. */ extends?: string[]; /** What it is called in other languages. */ words?: PluginOffer['words'] }
/** The signed list of what can be installed, which is used when it is newer than the one the application came with. */
export interface OfferSource { origin: string; publicKey: string; /** Of the list the application came with. */ serial: number; /** Ours have a list and rights of their own. */ reserved?: string[] }

const version = z.string().max(20).regex(/^\d+\.\d+\.\d+$/), digest = z.string().regex(/^[a-f0-9]{64}$/)
const release = z.object({
  version, app: version, permissions: z.string().max(40).array().max(20), opens: z.string().max(200).array().max(100),
  /** The points of other plugins it adds to. */
  extends: z.string().max(100).array().max(64).default([]),
  /** `any` for one without programs of a system. */
  platforms: z.record(z.string().regex(/^([a-z0-9]+-[a-z0-9]+|any)$/), z.object({ size: z.number().int().min(1).max(MAX_ARCHIVE), sha256: digest, content: digest })),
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
  installed(id: string): { version?: string; /** It came from here, so it is kept up to date from here. */ ours: boolean; permissions: string[]; opens: string[]; extends: string[] } | undefined
  /** A page of it is open and may hold work. */
  busy(id: string): boolean
  place(id: string, dir: string, release: { digest: string; permissions: PluginPermission[]; opens: string[]; adds: string[] }): Promise<void>
  changed(): void
}

export class PluginOffers {
  private lists = new Map<string, Catalog>()
  private arrivals = new Arrivals(() => this.host.changed())
  private problems = new Map<string, string>()
  /** Versions that are here and wait for a page to close, or for the next start. */
  private waiting = new Map<string, string>()
  private stop = new AbortController()
  private timer?: NodeJS.Timeout
  private tail: Promise<unknown> = Promise.resolve()
  private serial: number
  constructor(private folder: string, private offered: Offered[], private app: string, private host: OfferHost, private platform = process.platform + '-' + process.arch, private source?: OfferSource) { this.serial = source?.serial ?? 0 }

  name(id: string) { return this.offered.find((o) => o.id === id)?.name }
  /** False when it is not newer than what is known. */
  private know(text: string) {
    const { origin, publicKey, reserved } = this.source!, next = verifyDirectory(JSON.parse(text), publicKey)
    if (next.serial <= this.serial) return false
    const before = this.offered
    this.serial = next.serial
    this.offered = placed(next, origin).filter((o) => !reserved?.includes(o.id))
    // What another key has signed says nothing any more.
    for (const { id, publicKey } of before) if (this.offered.find((o) => o.id === id)?.publicKey !== publicKey) this.lists.delete(id)
    return true
  }

  private package(release: Release) { const on = release.platforms[this.platform] ? this.platform : 'any'; return release.platforms[on] && { on, ...release.platforms[on] } }
  private best(id: string) {
    return this.lists.get(id)?.releases.find((r): r is Release => !newer(r.app, this.app) && !!(r.platforms[this.platform] ?? r.platforms.any) && r.permissions.every((p) => Object.hasOwn(permissionLabels, p)))
  }
  /** The version that should be there instead: a newer one, or the one before when what is here was taken back. */
  private next(id: string) {
    const here = this.host.installed(id), to = this.best(id)
    if (!here?.ours || !to || !here.version || here.version === to.version) return
    return newer(to.version, here.version) || !this.lists.get(id)!.releases.some((r) => r.version === here.version) ? to : undefined
  }
  private extra(id: string, to: Release) {
    const here = this.host.installed(id)
    return { permissions: to.permissions.filter((p) => !here?.permissions.includes(p)), opens: to.opens.filter((o) => !here?.opens.includes(o)), extends: to.extends.filter((e) => !here?.extends.includes(e)) }
  }
  list(): PluginOffer[] {
    return this.offered.map(({ id, name, about, color, icon, extends: adds, words }) => {
      const here = this.host.installed(id), to = this.best(id), next = this.next(id), more = next && this.extra(id, next), known = this.lists.get(id)
      return {
        id, name, about, color, ...(icon && { icon }), ...(adds && { extends: adds }), ...(words && { words }), installed: !!here, progress: this.arrivals.get(id), problem: this.problems.get(id),
        ...(to ? { version: to.version, size: this.package(to)!.size, permissions: to.permissions, opens: to.opens, ...(to.extends.length && { extends: to.extends }) }
          : { unavailable: !known ? 'offline' as const : known.releases.some((r) => newer(r.app, this.app)) ? 'update' as const : 'platform' as const }),
        ...(more && (more.permissions.length || more.opens.length || more.extends.length) && { asks: { version: next.version, ...more } }),
      }
    })
  }

  async start() {
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 })
    // What a download left behind when the client ended.
    for (const name of await fs.readdir(this.folder)) if (name.startsWith('.')) await fs.rm(join(this.folder, name), { recursive: true, force: true }).catch(() => {})
    if (this.source) try { this.know(await fs.readFile(join(this.folder, '_' + directoryName), 'utf8')) } catch { /* Not fetched yet, or not ours. */ }
    for (const { id, publicKey } of this.offered) try { this.lists.set(id, verifyOffer(JSON.parse(await fs.readFile(join(this.folder, id + '.json'), 'utf8')), id, publicKey)) } catch { /* Not fetched yet, or not theirs. */ }
    // No page is open yet. Somebody who always works in the same project gets the new version now, or never.
    for (const { id } of this.offered) {
      const to = this.next(id)
      try { if (to && this.granted(id, to) && await this.put(id, to)) continue } catch (error) { console.warn('[plugins]', id, to?.version, error instanceof Error ? error.message : error) }
      await fs.rm(this.ready(id), { recursive: true, force: true }).catch(() => {})
    }
  }
  /** Shortly after the start, and then every few hours. */
  schedule(every = 6 * 3600_000, first = 20_000) {
    this.timer = setTimeout(() => { void this.refresh().finally(() => { if (!this.stop.signal.aborted) this.schedule(every, every) }) }, first).unref()
  }
  dispose() { clearTimeout(this.timer); this.stop.abort() }

  async refresh() {
    if (this.source) await this.look().catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins] what can be installed', error instanceof Error ? error.message : error) })
    for (const offered of this.offered) await this.read(offered).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins] list of', offered.id, error instanceof Error ? error.message : error) })
    this.host.changed()
    await this.settle()
  }
  private async get(name: string, origin: string) {
    const response = await fetch(new URL(name + '?t=' + Math.floor(Date.now() / 60_000), origin), { signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(15_000)]), redirect: 'error', cache: 'no-store', credentials: 'omit' })
    if (!response.ok) throw Error('HTTP ' + response.status)
    const text = await response.text()
    if (text.length > 1024 * 1024) throw Error('The list is too large')
    return text
  }
  /** Which plugins there are. */
  private async look() {
    const text = await this.get(directoryName, this.source!.origin)
    if (this.know(text)) await atomicFile(join(this.folder, '_' + directoryName), text)
  }
  private async read({ id, origin, publicKey }: Offered) {
    const text = await this.get('index.json', origin)
    const next = verifyOffer(JSON.parse(text), id, publicKey)
    if (next.serial <= (this.lists.get(id)?.serial ?? 0)) return
    this.lists.set(id, next)
    await atomicFile(join(this.folder, id + '.json'), text)
  }
  private granted(id: string, to: Release) { const more = this.extra(id, to); return !more.permissions.length && !more.opens.length && !more.extends.length }
  /** Brings what is installed up to date. Under an open page it only gets ready, and never with more rights than the user knows of. */
  async settle() {
    for (const { id } of this.offered) {
      const to = this.next(id)
      if (!to || this.arrivals.get(id) || !this.granted(id, to) || this.waiting.get(id) === to.version && this.host.busy(id)) continue
      await this.fetch(id, to, () => !this.host.busy(id)).catch((error) => { if (!this.stop.signal.aborted) console.warn('[plugins]', id, to.version, error instanceof Error ? error.message : error) })
    }
  }
  /** @param seen what the user was shown. Something else is not installed. */
  async install(id: string, seen: Shown) {
    if (!this.lists.has(id)) await this.refresh()
    const to = this.best(id)
    if (!to) throw Error('暂时无法安装，请检查网络后重试')
    expect(to, seen)
    if (this.arrivals.get(id)) throw Error('正在安装')
    await this.fetch(id, to, () => true)
  }
  private fetch(id: string, to: Release, wanted: () => boolean) {
    this.problems.delete(id)
    this.arrivals.expect(id, this.package(to)!.size)
    const run = this.tail.then(() => this.bring(id, to, wanted)).catch((error) => { if (!this.stop.signal.aborted) this.problems.set(id, error instanceof Error ? error.message : String(error)); throw error })
      .finally(() => { this.arrivals.over(id) })
    this.tail = run.catch(() => {})
    return run
  }
  private ready(id: string) { return join(this.folder, 'ready-' + id) }
  /** What is in a folder, when it is exactly this version. */
  private async examine(id: string, to: Release, dir: string) {
    const found = await contents(dir)
    if (found.digest !== this.package(to)!.content) throw Error('下载的插件与清单不符')
    const { manifest, problems } = lintManifest(JSON.parse(await fs.readFile(join(dir, 'plugin.json'), 'utf8')), (path) => found.files.has(path))
    if (!manifest || problems.length) throw Error(problems.join('；'))
    // What the user was shown comes from the list, so it must be all that the plugin asks for.
    if (manifest.id !== id || manifest.version !== to.version || requiredPermissions(manifest).some((p) => !to.permissions.includes(p)) || opensOf(manifest).some((o) => !to.opens.includes(o)) || addsOf(manifest).some((a) => !to.extends.includes(a))) throw Error('下载的插件与清单不符')
    return { digest: found.digest, permissions: requiredPermissions(manifest), opens: opensOf(manifest), adds: addsOf(manifest) }
  }
  /** Installs what was fetched before. False when it is not there, or not this version. */
  private async put(id: string, to: Release) {
    const dir = this.ready(id), release = await this.examine(id, to, dir).catch(() => undefined)
    if (!release) return false
    await this.host.place(id, dir, release)
    this.waiting.delete(id)
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    return true
  }
  private async bring(id: string, to: Release, wanted: () => boolean) {
    if (this.waiting.get(id) === to.version && wanted() && await this.put(id, to)) return
    const origin = this.offered.find((o) => o.id === id)?.origin, pkg = this.package(to)!, name = randomUUID(), archive = join(this.folder, '.download-' + name), unpacked = join(this.folder, '.unpack-' + name)
    if (!origin) throw Error('这个插件已经不再提供')
    try {
      await fs.mkdir(unpacked, { recursive: true })
      await this.arrivals.fetch(id, origin, { file: `${to.version}-${pkg.on}.tgz`, size: pkg.size, sha256: pkg.sha256 }, archive, this.stop.signal)
      await extractTgz(createReadStream(archive), unpacked, id + '/', () => false)
      const release = await this.examine(id, to, unpacked)
      this.stop.signal.throwIfAborted()
      if (wanted()) { await this.host.place(id, unpacked, release); this.waiting.delete(id); await fs.rm(this.ready(id), { recursive: true, force: true }).catch(() => {}); return }
      await fs.rm(this.ready(id), { recursive: true, force: true })
      await fs.rename(unpacked, this.ready(id))
      this.waiting.set(id, to.version)
    } finally {
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpacked, { recursive: true, force: true }).catch(() => {})
    }
  }
}
