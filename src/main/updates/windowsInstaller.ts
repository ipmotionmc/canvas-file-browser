import { spawn } from 'node:child_process'
import { createHash, sign, verify, type KeyObject } from 'node:crypto'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { newer, validVersion } from '../../core/macRelease'
import { validNotes } from '../../core/updates'
import { channel, productId } from './protocol'

// A Windows install updates itself with the full NSIS installer. The website's windows-release.json is
// signed with the release key, so its size and sha256 can be trusted before anything is downloaded or run.
export const windowsKind = 'bohu-windows' as const
export const windowsPlatform = 'windows-x64'
export const windowsOrigin = 'https://oss.zqyd.setbug.com/bohu/beta/windows-x64/'
/** The website keeps every installer too, for as long as the CDN copy is not there. */
export const windowsMirror = 'https://www.shinghan.com/canvas/files/'
export const windowsInstallerName = (version: string) => 'Bohu-win-' + version + '-x64.exe'
export const maxInstaller = 512 * 1024 * 1024

export interface WindowsFields { version: string; size: number; sha256: string; date?: string; notes?: string }
export interface WindowsRelease extends WindowsFields {
  kind: typeof windowsKind
  product: string
  channel: string
  platform: string
  file: string
  signature: string
}

/**
 * What gets signed. The fields older clients read come first and keep their names; the rest bind the
 * signature to Windows installers of this app, so no other signed file of the release key passes for one.
 */
export function windowsFields(f: WindowsFields) {
  return {
    version: f.version, size: f.size, sha256: f.sha256, ...(f.date && { date: f.date }), ...(f.notes && { notes: f.notes }),
    kind: windowsKind, product: productId, channel, platform: windowsPlatform, file: windowsInstallerName(f.version),
  }
}
export function signWindowsRelease(f: WindowsFields, key: KeyObject): WindowsRelease {
  const data = windowsFields(f)
  return { ...data, signature: sign(null, Buffer.from(JSON.stringify(data)), key).toString('base64') }
}
export function verifyWindowsRelease(value: unknown, publicKey: string): WindowsRelease {
  if (!value || typeof value !== 'object') throw Error('Missing release')
  const { signature, ...data } = value as WindowsRelease
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(data)), publicKey, Buffer.from(signature, 'base64')))
    throw Error('Invalid release signature')
  const r = data as Omit<WindowsRelease, 'signature'>
  if (r.kind !== windowsKind || r.product !== productId || r.channel !== channel || r.platform !== windowsPlatform ||
      !validVersion(r.version) || r.file !== windowsInstallerName(r.version) || !validNotes(r.notes) ||
      (r.date !== undefined && !(typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date))) ||
      !Number.isSafeInteger(r.size) || r.size < 1 || r.size > maxInstaller ||
      typeof r.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(r.sha256))
    throw Error('Incompatible Windows release')
  return value as WindowsRelease
}

async function hashFile(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
function hashFileSync(path: string) {
  const hash = createHash('sha256')
  const buffer = Buffer.alloc(1 << 20)
  const fd = fs.openSync(path, 'r')
  try {
    for (let n; (n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, n))
  } finally { fs.closeSync(fd) }
  return hash.digest('hex')
}
const length = (path: string) => fs.promises.stat(path).then(s => s.size, () => 0)

/** The source cannot serve this file (missing, or a different one). Try the next source. */
class Unavailable extends Error {}

export interface DownloadOptions {
  /** Base URLs tried in order; the file name is appended. */
  sources: string[]
  onProgress?: (received: number, total: number) => void
  /** Retries on one source after a dropped connection, counted again whenever bytes arrive. */
  retries?: number
  /** A connection that sends nothing for this long is dropped and resumed. */
  stallMs?: number
  fetch?: typeof fetch
  wait?: (ms: number) => Promise<void>
}

/** Continues `part` from where it stops, or starts it over when the server ignores the range. */
async function fetchInto(url: URL, part: string, size: number, o: DownloadOptions) {
  let have = await length(part)
  if (have > size) { await fs.promises.rm(part, { force: true }); have = 0 }
  if (have === size) return
  o.onProgress?.(have, size)
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), o.stallMs ?? 30_000) }
  alive()
  try {
    const response = await (o.fetch ?? fetch)(url, {
      headers: have ? { range: 'bytes=' + have + '-' } : {},
      signal: controller.signal, cache: 'no-store', credentials: 'omit',
    })
    let offset = 0
    if (response.status === 206) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
      if (!range || Number(range[3]) !== size) { await response.body?.cancel(); throw new Unavailable('Different file') }
      if (Number(range[1]) !== have) { await response.body?.cancel(); await fs.promises.rm(part, { force: true }); throw Error('Unexpected range') }
      offset = have
    } else if (response.status === 416) {
      await response.body?.cancel()
      await fs.promises.rm(part, { force: true })
      throw Error('Range not satisfiable')
    } else if (response.status === 200) {
      const declared = response.headers.get('content-length')
      if (declared !== null && Number(declared) !== size) { await response.body?.cancel(); throw new Unavailable('Different file') }
    } else {
      await response.body?.cancel()
      throw new Unavailable('HTTP ' + response.status)
    }
    if (!response.body) throw Error('Empty response')
    const reader = response.body.getReader()
    const handle = await fs.promises.open(part, offset ? 'a' : 'w', 0o600)
    try {
      let received = offset
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        alive()
        if (received + value.byteLength > size) { await reader.cancel(); throw new Unavailable('Too large') }
        await handle.write(value)
        received += value.byteLength
        o.onProgress?.(received, size)
      }
      if (received !== size) throw Error('Download interrupted')
    } finally { await handle.close() }
  } finally { clearTimeout(timer) }
}

/**
 * Downloads `file` from the first source that has it, resuming after dropped connections and across app
 * restarts (the bytes wait in `file.part`). It only takes the final name once its size and sha256 match.
 */
export async function downloadFile(file: string, size: number, sha256: string, o: DownloadOptions) {
  const part = file + '.part'
  const name = file.split(/[\\/]/).pop()!
  const wait = o.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const retries = o.retries ?? 5
  if (await length(file) === size && await hashFile(file) === sha256) { o.onProgress?.(size, size); return }
  let failure: unknown = Error('No update source')
  for (const base of o.sources) {
    let complete = false
    for (let attempt = 0; !complete;) {
      const before = await length(part)
      try {
        await fetchInto(new URL(name, base), part, size, o)
        complete = true
      } catch (error) {
        failure = error
        if (error instanceof Unavailable) break
        // A connection that brought bytes before it dropped starts the count again.
        attempt = await length(part) > before ? 1 : attempt + 1
        if (attempt > retries) break
        await wait(Math.min(30_000, 1000 * 2 ** (attempt - 1)))
      }
    }
    if (!complete) continue
    if (await hashFile(part) === sha256) { await fs.promises.rename(part, file); return }
    await fs.promises.rm(part, { force: true })
    failure = Error('Update checksum mismatch')
  }
  throw failure
}

/** electron-builder's NSIS installer: as an update of the installed app, and started again when asked. It is run
 * silently, but one that starts the app again shows its own progress window: see scripts/release/installer.nsh. */
export const installArgs = (relaunch: boolean) => ['--updated', '/S', ...(relaunch ? ['--force-run'] : [])]
export function runInstaller(file: string, relaunch: boolean, run: typeof spawn = spawn) {
  const child = run(file, installArgs(relaunch), { detached: true, stdio: 'ignore' })
  child.on('error', error => console.warn('[update] installer', error.message))
  child.unref()
}

/** Automatic installs (on quit or start) stop after this many tries of one version; a click always tries. */
export const automaticTries = 2

interface Saved { release?: WindowsRelease; tries?: number }

/** The downloaded installer for a newer version and how often it was started, kept in `root`. */
export function windowsUpdater(root: string, publicKey: string, installed: string) {
  const statePath = join(root, 'state.json')
  const read = (): Saved => {
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'))
      return saved && typeof saved === 'object' ? saved : {}
    } catch { return {} }
  }
  const save = (next: Saved) => {
    fs.mkdirSync(root, { recursive: true })
    const temp = statePath + '.' + process.pid + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600 })
    fs.renameSync(temp, statePath)
  }
  const usable = (value: unknown) => {
    try {
      const r = verifyWindowsRelease(value, publicKey)
      return newer(r.version, installed) ? r : undefined
    } catch { return undefined }
  }
  /** Removes installers of other versions, including ones already installed. */
  const tidy = (keep?: WindowsRelease) => {
    let names: string[] = []
    try { names = fs.readdirSync(root) } catch { return }
    for (const name of names) {
      if (!/^Bohu-win-.*\.exe(?:\.part)?$/.test(name) || (keep && (name === keep.file || name === keep.file + '.part'))) continue
      try { fs.rmSync(join(root, name), { force: true }) } catch { /* in use; next time */ }
    }
  }
  return {
    root,
    /** The installer of an earlier download when it is newer than this app and still matches its signed release. */
    staged(): WindowsRelease | undefined {
      const saved = read()
      const r = usable(saved.release)
      tidy(r)
      if (!r) { if (saved.release) save({}); return }
      const file = join(root, r.file)
      try {
        const stat = fs.lstatSync(file)
        if (stat.isFile() && stat.size === r.size && hashFileSync(file) === r.sha256) return r
      } catch { /* still downloading, or gone */ }
    },
    async download(release: WindowsRelease, o: DownloadOptions) {
      const r = usable(release)
      if (!r) throw Error('Not a newer Windows release')
      const saved = read()
      if (saved.release?.version !== r.version || saved.release.sha256 !== r.sha256) save({ release: r })
      tidy(r)
      const file = join(root, r.file)
      await downloadFile(file, r.size, r.sha256, o)
      return file
    },
    /** The staged installer, checked again, for one install run. Undefined when none, or automatic tries ran out. */
    take(manual: boolean) {
      const r = this.staged()
      if (!r) return
      const saved = read()
      const tries = Number.isSafeInteger(saved.tries) ? saved.tries! : 0
      if (!manual && tries >= automaticTries) return
      save({ release: r, tries: tries + 1 })
      return join(root, r.file)
    },
  }
}
export type WindowsUpdater = ReturnType<typeof windowsUpdater>
