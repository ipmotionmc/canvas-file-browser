import { constants, createReadStream, existsSync, readFileSync, writeFileSync, promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { RUNTIME_TOOLS, type RuntimeStatus, type RuntimeTool } from '@core/runtime'
import type { Broadcast, Registry } from '../host'
import { catalog, packageFor, runtimeOrigin, type RuntimePackage } from './catalog'
import { extractTgz } from './tar'

let root: string | undefined

/** The app's own tools folder: beside its data on macOS, under Local AppData on Windows so it never roams. */
export function runtimeRoot(userData: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform) {
  return platform === 'win32' && env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Bohu', 'runtime') : join(userData, 'runtime')
}
/** Tools the person chose to run from this folder even though they have their own. */
let preferred: Partial<Record<RuntimeTool, boolean>> = {}
export function configureRuntime(folder: string) {
  root = folder
  try { preferred = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))?.preferred ?? {} } catch { preferred = {} }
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

const folderOf = (tool: RuntimeTool) => join(root!, tool, catalog[tool].version)
/** The installed program, when this app installed it. Used after the person's own installation. */
export function installedExecutable(tool: RuntimeTool, pkg = packageFor(tool)) {
  if (!root || !pkg) return
  const file = join(folderOf(tool), pkg.entry)
  return existsSync(file) ? file : undefined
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
  constructor(private broadcast: Broadcast, options: {
    origin?: string
    pkg?: (tool: RuntimeTool) => RuntimePackage | undefined
    /** Where the person's own copy is, if any. */
    system?: (tool: RuntimeTool) => string | undefined
  } = {}) {
    this.origin = options.origin ?? runtimeOrigin
    this.pkg = options.pkg ?? (tool => packageFor(tool))
    this.system = options.system ?? (() => undefined)
  }

  status(tool: RuntimeTool): RuntimeStatus {
    const pkg = this.pkg(tool)
    const base = { tool, version: catalog[tool].version, size: pkg?.size, preferred: runtimePreferred(tool), system: this.system(tool) }
    if (!pkg || !root) return { ...base, state: 'unsupported' }
    const live = this.states.get(tool)
    if (live && live.state !== 'installed') return { ...live, preferred: base.preferred, system: base.system }
    return { ...base, state: installedExecutable(tool, pkg) ? 'installed' : 'absent' }
  }
  private set(tool: RuntimeTool, patch: Partial<RuntimeStatus>) {
    const next = { ...this.status(tool), ...patch, tool }
    this.states.set(tool, next)
    this.broadcast('runtime:change', next)
    return next
  }

  async install(tool: RuntimeTool) {
    const pkg = this.pkg(tool)
    if (!pkg || !root) throw Error('这台电脑的系统暂不支持一键安装')
    if (this.jobs.has(tool)) return this.status(tool)
    if (installedExecutable(tool, pkg)) return this.set(tool, { state: 'installed', progress: undefined, error: undefined })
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
      await fs.rm(folderOf(tool), { recursive: true, force: true })
      await fs.rename(unpack, folderOf(tool))
      // The first start of a new program is slow while the system checks it. Do it here, with time to spare,
      // so detection right after finds it, and an install that cannot start is not kept.
      try { await promisify(execFile)(join(folderOf(tool), pkg.entry), pkg.check ?? ['--version'], { timeout: 120_000, windowsHide: true }) }
      catch (error) {
        await fs.rm(folderOf(tool), { recursive: true, force: true }).catch(() => {})
        throw Error('安装后无法启动：' + (error instanceof Error ? error.message.split('\n')[0] : String(error)))
      }
      // Only the version this app uses is kept.
      for (const name of await fs.readdir(parent)) {
        if (name !== catalog[tool].version) await fs.rm(join(parent, name), { recursive: true, force: true }).catch(() => {})
      }
      // Installing is choosing it: it is used from now on, also by people who have their own.
      prefer(tool, true)
      return this.set(tool, { state: 'installed', progress: undefined })
    } catch (error) {
      const cancelled = controller.signal.aborted
      const message = cancelled ? undefined : error instanceof Error ? error.message : String(error)
      console.warn('[runtime]', tool, cancelled ? 'cancelled' : message)
      return this.set(tool, { state: cancelled ? 'absent' : 'failed', progress: undefined, error: message })
    } finally {
      this.jobs.delete(tool)
      await fs.rm(archive, { force: true }).catch(() => {})
      await fs.rm(unpack, { recursive: true, force: true }).catch(() => {})
    }
  }
  cancel(tool: RuntimeTool) { this.jobs.get(tool)?.abort() }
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
  }
}
