import { constants, createReadStream, existsSync, readdirSync, readFileSync, writeFileSync, promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { RUNTIME_TOOLS, type RuntimeStatus, type RuntimeTool } from '@core/runtime'
import type { Broadcast, Registry } from '../host'
import { manifestName, packageFor, releaseOf, runtimeOrigin, useManifest, verifyManifest, type RuntimePackage } from './catalog'
import { releasePublicKey } from '../updates/releaseKey'
import { extractTgz } from './tar'

let root: string | undefined

/** The app's own tools folder: beside its data on macOS, under Local AppData on Windows so it never roams. */
export function runtimeRoot(userData: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform) {
  return platform === 'win32' && env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Bohu', 'runtime') : join(userData, 'runtime')
}
/** Tools the person chose to run from this folder even though they have their own. */
let preferred: Partial<Record<RuntimeTool, boolean>> = {}
export function configureRuntime(folder: string, publicKey = releasePublicKey) {
  root = folder
  try { preferred = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))?.preferred ?? {} } catch { preferred = {} }
  // The newest manifest seen from the CDN, kept for when it cannot be reached.
  try { useManifest(verifyManifest(JSON.parse(readFileSync(join(folder, manifestName), 'utf8')), publicKey)) } catch { /* The app's own. */ }
}
export const runtimePreferred = (tool: RuntimeTool) => !!preferred[tool]
function prefer(tool: RuntimeTool, value: boolean) {
  if (!root || !!preferred[tool] === value) return
  preferred = { ...preferred, [tool]: value }
  try {
    if (!existsSync(root)) return
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ preferred }))
  } catch { /* Kept for this run. */ }
}

const folderOf = (tool: RuntimeTool, version = releaseOf(tool).version) => join(root!, tool, version)
const INSTALLED = '.runtime.json'
const numbers = (version: string) => version.split(/[.+-]/).map(n => parseInt(n, 10) || 0)
const newerVersion = (a: string, b: string) => {
  const x = numbers(a), y = numbers(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** Every version of a tool installed here that can still start, newest first, with its program. */
export function installedVersions(tool: RuntimeTool, pkg = packageFor(tool)): { version: string; file: string }[] {
  if (!root || !pkg || !existsSync(join(root, tool))) return []
  const found: { version: string; file: string }[] = []
  for (const version of readdirSync(join(root, tool))) {
    if (version.startsWith('.')) continue
    // Each install notes its program; older installs used the current package's.
    let entry = pkg.entry
    try { entry = JSON.parse(readFileSync(join(folderOf(tool, version), INSTALLED), 'utf8'))?.entry ?? entry } catch { /* Older install. */ }
    if (typeof entry !== 'string' || !entry.startsWith('bin/') || entry.includes('..')) continue
    const file = join(folderOf(tool, version), entry)
    if (existsSync(file)) found.push({ version, file })
  }
  return found.sort((a, b) => newerVersion(a.version, b.version) ? -1 : newerVersion(b.version, a.version) ? 1 : 0)
}
/**
 * The installed program to run: the manifest's version when it is here, otherwise the newest one that is,
 * so an upgrade still downloading never leaves people without the tool.
 */
export function installedExecutable(tool: RuntimeTool, pkg = packageFor(tool)) {
  if (!root || !pkg) return
  const current = join(folderOf(tool), pkg.entry)
  if (existsSync(current)) return current
  return installedVersions(tool, pkg)[0]?.file
}

/** Another program from an installed tool's bin folder, such as ffprobe next to ffmpeg. */
export function installedProgram(tool: RuntimeTool, name: string, pkg = packageFor(tool)) {
  const main = installedExecutable(tool, pkg)
  if (!main) return
  const file = join(dirname(main), name + (process.platform === 'win32' ? '.exe' : ''))
  return existsSync(file) ? file : undefined
}

class Mismatch extends Error {}

/**
 * Downloads with the digest computed on the way. A dropped connection continues from where it stopped
 * (HTTP Range), a few times; a server that ignores the range starts the file over.
 */
async function download(origin: string, pkg: RuntimePackage, file: string, signal: AbortSignal, progress: (percent: number) => void, attempts = 5) {
  const url = new URL(pkg.file, origin)
  let hash = createHash('sha256')
  let size = 0
  const handle = await fs.open(file, 'wx', 0o600)
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, {
          signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
          headers: size ? { Range: 'bytes=' + size + '-' } : {},
        })
        if (size && response.status !== 206) { hash = createHash('sha256'); size = 0; await handle.truncate(0) }
        if (!response.ok || !response.body) throw new Mismatch('下载失败（' + response.status + '）')
        if (size && !response.headers.get('content-range')?.startsWith('bytes ' + size + '-')) throw Error('Unexpected range')
        const reader = response.body.getReader()
        for (;;) {
          // A stalled connection is given up after a minute.
          let stall: NodeJS.Timeout | undefined
          const { value, done } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => { stall = setTimeout(() => reject(Error('网络中断')), 60_000) }),
          ]).finally(() => clearTimeout(stall))
          if (done) break
          if (size + value.byteLength > pkg.size) { await reader.cancel(); throw new Mismatch('下载内容与预期不符') }
          hash.update(value)
          await handle.write(value, 0, value.byteLength, size)
          size += value.byteLength
          progress(Math.floor(100 * size / pkg.size))
        }
        if (size === pkg.size) break
        throw Error('Connection closed early')
      } catch (error) {
        if (signal.aborted || error instanceof Mismatch || attempt >= attempts) {
          throw error instanceof Mismatch || signal.aborted ? error : Error('网络中断，请重试')
        }
        console.warn('[runtime] download interrupted at', size, 'bytes, continuing')
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 1000 * attempt)))
      }
    }
  } finally { await handle.close() }
  if (hash.digest('hex') !== pkg.sha256) throw Error('下载内容校验失败，请重试')
}

export class Runtime {
  private states = new Map<RuntimeTool, RuntimeStatus>()
  private jobs = new Map<RuntimeTool, AbortController>()
  private origin: string
  private pkg: (tool: RuntimeTool) => RuntimePackage | undefined
  private system: (tool: RuntimeTool) => string | undefined
  private publicKey: string
  constructor(private broadcast: Broadcast, options: {
    origin?: string
    pkg?: (tool: RuntimeTool) => RuntimePackage | undefined
    /** Where the person's own copy is, if any. */
    system?: (tool: RuntimeTool) => string | undefined
    /** The key manifests are signed with. */
    publicKey?: string
  } = {}) {
    this.origin = options.origin ?? runtimeOrigin
    this.pkg = options.pkg ?? (tool => packageFor(tool))
    this.system = options.system ?? (() => undefined)
    this.publicKey = options.publicKey ?? releasePublicKey
  }

  status(tool: RuntimeTool): RuntimeStatus {
    const pkg = this.pkg(tool)
    const installed = installedVersions(tool, pkg)[0]?.version
    const base = { tool, version: releaseOf(tool).version, size: pkg?.size, preferred: runtimePreferred(tool), system: this.system(tool), installed }
    if (!pkg || !root) return { ...base, state: 'unsupported' }
    const live = this.states.get(tool)
    if (live && live.state !== 'installed') return { ...live, preferred: base.preferred, system: base.system, installed }
    return { ...base, state: installed ? 'installed' : 'absent' }
  }
  private set(tool: RuntimeTool, patch: Partial<RuntimeStatus>) {
    const next = { ...this.status(tool), ...patch, tool }
    this.states.set(tool, next)
    this.broadcast('runtime:change', next)
    return next
  }

  /** Installs the manifest's version. In the background (an upgrade), the person's choice of copy is left as it is. */
  async install(tool: RuntimeTool, background = false) {
    // Asked for by hand, it installs the latest version published, not the one the app shipped with.
    if (!background && !this.jobs.has(tool)) await this.readManifest(this.publicKey, 5_000)
    const pkg = this.pkg(tool)
    if (!pkg || !root) throw Error('这台电脑的系统暂不支持一键安装')
    if (this.jobs.has(tool)) return this.status(tool)
    if (existsSync(join(folderOf(tool), pkg.entry))) return this.set(tool, { state: 'installed', progress: undefined, error: undefined })
    const controller = new AbortController()
    this.jobs.set(tool, controller)
    const parent = join(root, tool)
    const id = randomUUID()
    const archive = join(parent, '.download-' + id), unpack = join(parent, '.unpack-' + id)
    try {
      await fs.mkdir(parent, { recursive: true })
      this.set(tool, { state: 'downloading', progress: 0, error: undefined })
      let shown = -1
      await download(this.origin, pkg, archive, controller.signal, percent => {
        if (percent !== shown) { shown = percent; this.set(tool, { state: 'downloading', progress: percent }) }
      })
      this.set(tool, { state: 'unpacking', progress: 100 })
      await fs.mkdir(unpack)
      await extractTgz(createReadStream(archive), unpack, pkg.root, path => path.startsWith('bin/') || path.startsWith('codex-path/') || path.endsWith('.exe'))
      await fs.access(join(unpack, pkg.entry), process.platform === 'win32' ? constants.F_OK : constants.X_OK)
      controller.signal.throwIfAborted()
      await fs.writeFile(join(unpack, INSTALLED), JSON.stringify({ version: releaseOf(tool).version, entry: pkg.entry }))
      await fs.rm(folderOf(tool), { recursive: true, force: true })
      await fs.rename(unpack, folderOf(tool))
      // The first start of a new program is slow while the system checks it. Do it here, with time to spare,
      // so detection right after finds it, and an install that cannot start is not kept.
      try { await promisify(execFile)(join(folderOf(tool), pkg.entry), pkg.check ?? ['--version'], { timeout: 120_000, windowsHide: true }) }
      catch (error) {
        await fs.rm(folderOf(tool), { recursive: true, force: true }).catch(() => {})
        throw Error('安装后无法启动：' + (error instanceof Error ? error.message.split('\n')[0] : String(error)))
      }
      // Only the version in use is kept. A copy still running (Windows) goes the next time.
      await this.tidy(tool)
      // Installing is choosing it: it is used from now on, also by people who have their own.
      if (!background) prefer(tool, true)
      return this.set(tool, { state: 'installed', progress: undefined })
    } catch (error) {
      const cancelled = controller.signal.aborted
      const message = cancelled ? undefined : error instanceof Error ? error.message : String(error)
      console.warn('[runtime]', tool, cancelled ? 'cancelled' : message)
      // A failed upgrade leaves the version that works in place, and says so only in the log.
      if (background) { this.states.delete(tool); return this.set(tool, {}) }
      return this.set(tool, { state: cancelled ? 'absent' : 'failed', progress: undefined, error: message })
    } finally {
      this.jobs.delete(tool)
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpack, { recursive: true, force: true }).catch(() => {})
    }
  }
  cancel(tool: RuntimeTool) { this.jobs.get(tool)?.abort() }
  /** Removes versions other than the manifest's, once that one is installed. */
  private async tidy(tool: RuntimeTool) {
    if (!root || !existsSync(join(folderOf(tool), this.pkg(tool)?.entry ?? '-'))) return
    for (const name of await fs.readdir(join(root, tool)).catch(() => [] as string[])) {
      if (name !== releaseOf(tool).version) await fs.rm(join(root, tool, name), { recursive: true, force: true }).catch(() => {})
    }
  }
  /**
   * Looks for newer tools: reads the signed manifest from the CDN, keeps it when its serial is higher,
   * then installs the new version of every tool installed here, in the background. Tools never installed are left alone.
   */
  async refresh(publicKey = this.publicKey) {
    if (!root) return
    await this.readManifest(publicKey)
    for (const tool of RUNTIME_TOOLS) {
      if (installedVersions(tool, this.pkg(tool)).length) {
        await this.tidy(tool)
        await this.install(tool, true)
      }
    }
  }
  /** Takes the signed manifest from the CDN when it is newer than the one in use, and keeps a copy. */
  private async readManifest(publicKey = this.publicKey, timeout = 15_000) {
    if (!root) return
    try {
      const response = await fetch(new URL(manifestName + '?t=' + Math.floor(Date.now() / 60_000), this.origin), {
        signal: AbortSignal.timeout(timeout), redirect: 'error', cache: 'no-store', credentials: 'omit',
      })
      const text = response.ok ? await response.text() : ''
      if (text && text.length < 65536) {
        const signed = JSON.parse(text)
        if (useManifest(verifyManifest(signed, publicKey))) {
          await fs.mkdir(root, { recursive: true })
          await fs.writeFile(join(root, manifestName), JSON.stringify(signed))
          for (const tool of RUNTIME_TOOLS) this.set(tool, {})
        }
      }
    } catch (error) { console.warn('[runtime] manifest', error instanceof Error ? error.message : error) }
  }
  /** At start, after the app settles, and then every few hours. */
  schedule(every = 6 * 3600_000, first = 30_000) {
    setTimeout(() => {
      void this.refresh()
      setInterval(() => void this.refresh(), every).unref()
    }, first).unref()
  }
  /** Switches between the installed copy and the person's own. */
  use(tool: RuntimeTool, value: boolean) {
    if (value && !installedExecutable(tool, this.pkg(tool))) throw Error('请先下载')
    prefer(tool, value)
    return this.set(tool, {})
  }
  async remove(tool: RuntimeTool) {
    this.cancel(tool)
    if (root) await fs.rm(join(root, tool), { recursive: true, force: true })
    prefer(tool, false)
    this.states.delete(tool)
    return this.set(tool, { state: this.status(tool).state === 'unsupported' ? 'unsupported' : 'absent', progress: undefined, error: undefined })
  }

  register({ handle }: Registry) {
    const valid = (tool: unknown): RuntimeTool => {
      if (!RUNTIME_TOOLS.includes(tool as RuntimeTool)) throw Error('Unknown tool')
      return tool as RuntimeTool
    }
    handle('runtime:status', (_, tool) => this.status(valid(tool)))
    handle('runtime:install', (_, tool) => this.install(valid(tool)))
    handle('runtime:cancel', (_, tool) => { this.cancel(valid(tool)) })
    handle('runtime:remove', (_, tool) => this.remove(valid(tool)))
    handle('runtime:use', (_, tool, value) => this.use(valid(tool), value === true))
    handle('runtime:check', async () => { await this.refresh(); return RUNTIME_TOOLS.map(tool => this.status(tool)) })
  }
}
