import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { generateKeyPairSync, sign } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  automaticTries, downloadFile, installArgs, runInstaller, signWindowsRelease, verifyWindowsRelease, windowsFields,
  windowsInstallerName, windowsUpdater, type WindowsRelease,
} from '../src/main/updates/windowsInstaller.ts'
import { releasePublicKey } from '../src/main/updates/releaseKey.ts'
import { latest } from '../src/main/updates/windows.ts'
import { channel, installerName, platform, productId, sha256, zipName } from '../src/main/updates/protocol.ts'

const keys = generateKeyPairSync('ed25519')
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const installer = Buffer.alloc(300_000)
for (let i = 0; i < installer.length; i++) installer[i] = (i * 31 + (i >> 8)) & 0xff
const release = (version = '0.1.8', overrides: Partial<WindowsRelease> = {}) =>
  signWindowsRelease({ version, size: installer.length, sha256: sha256(installer), date: '2026-12-30', notes: '- 新功能', ...overrides }, keys.privateKey)
const resign = (data: object) => ({ ...data, signature: sign(null, Buffer.from(JSON.stringify(data)), keys.privateKey).toString('base64') })
const temp = (t: { after: (fn: () => void) => void }) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'bohu-win-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('the app carries the same release public key as scripts/release/update-public.pem', () => {
  assert.equal(releasePublicKey, fs.readFileSync('scripts/release/update-public.pem', 'utf8'))
})

test('a signed Windows release verifies; tampering and other kinds of signed files do not', () => {
  const r = release()
  assert.deepEqual(verifyWindowsRelease(JSON.parse(JSON.stringify(r)), pem), r)
  // Old clients keep reading version and notes from the same file.
  assert.deepEqual(latest(JSON.parse(JSON.stringify(r)), '0.1.6'), { version: '0.1.8', notes: '- 新功能' })
  assert.deepEqual(Object.keys(r).slice(0, 5), ['version', 'size', 'sha256', 'date', 'notes'])
  const { signature, ...unsigned } = r
  assert.throws(() => verifyWindowsRelease(unsigned, pem), /signature/)
  for (const patch of [{ version: '0.1.9' }, { size: 1 }, { sha256: '0'.repeat(64) }, { notes: '- 别的' }, { file: 'evil.exe' }])
    assert.throws(() => verifyWindowsRelease({ ...r, ...patch }, pem), /signature/)
  const other = generateKeyPairSync('ed25519').privateKey
  assert.throws(() => verifyWindowsRelease(signWindowsRelease(unsigned, other), pem), /signature/)
  // Signed with the right key, but not a Windows installer of this app.
  for (const patch of [{ kind: 'bohu-runtime' }, { product: 'xinghan' }, { platform: 'macos-apple' }, { channel: 'stable' },
    { file: '../Bohu.exe' }, { size: 1024 ** 3 }, { sha256: 'x' }, { date: 'today' }, { version: '1.0' }]) {
    assert.throws(() => verifyWindowsRelease(resign({ ...unsigned, ...patch }), pem), /Incompatible/, JSON.stringify(patch))
  }
  // A Mac update manifest signed with the same key never passes for a Windows release.
  const mac = resign({ version: '0.1.8', file: zipName('0.1.8'), size: 22, sha1: '', force: false,
    fullFile: { fileName: installerName('0.1.8'), size: 512, sha512: '' }, product: productId, channel, platform,
    runtime: 'x', releaseDate: '2026-12-17', sha256: sha256(installer), asarSize: 1, asarSha256: sha256(installer) })
  assert.throws(() => verifyWindowsRelease(mac, pem), /Incompatible/)
  assert.equal(windowsFields({ version: '0.1.8', size: 1, sha256: 'a' }).file, windowsInstallerName('0.1.8'))
  assert.equal('date' in windowsFields({ version: '0.1.8', size: 1, sha256: 'a' }), false)
})

type Handler = (req: IncomingMessage, res: ServerResponse) => void
async function serve(t: { after: (fn: () => Promise<void> | void) => void }, handler: Handler) {
  const requests: { url: string; range?: string }[] = []
  const server = createServer((req, res) => { requests.push({ url: req.url!, range: req.headers.range }); handler(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }))
  return { base: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/files/', requests }
}
/** Serves `body` with range support. `cut` ends the connection after that many bytes of a response. */
function ranged(body: Buffer, cut?: (n: number) => number | undefined): Handler {
  let n = 0
  return (req, res) => {
    const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
    const start = match ? Number(match[1]) : 0
    if (start >= body.length) { res.writeHead(416, { 'content-range': 'bytes */' + body.length }); return res.end() }
    res.writeHead(match ? 206 : 200, {
      'content-length': body.length - start,
      ...(match && { 'content-range': 'bytes ' + start + '-' + (body.length - 1) + '/' + body.length }),
    })
    const limit = cut?.(n++)
    if (limit === undefined) return res.end(body.subarray(start))
    res.write(body.subarray(start, start + limit), () => setTimeout(() => res.destroy(), 30))
  }
}
const fast = { wait: async () => {}, stallMs: 2000 }

test('the installer downloads with progress and resumes after dropped connections', async t => {
  const dir = temp(t)
  const { base, requests } = await serve(t, ranged(installer, n => n < 3 ? 70_000 : undefined))
  const progress: number[] = []
  const file = join(dir, windowsInstallerName('0.1.8'))
  await downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [base], onProgress: (received, total) => progress.push(Math.floor(100 * received / total)) })
  assert.ok(fs.readFileSync(file).equals(installer))
  assert.equal(fs.existsSync(file + '.part'), false)
  assert.deepEqual(requests.map(r => r.range), [undefined, 'bytes=70000-', 'bytes=140000-', 'bytes=210000-'])
  assert.ok(requests.every(r => r.url === '/files/' + windowsInstallerName('0.1.8')))
  assert.equal(progress.at(-1), 100)
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b), 'progress never goes back')
})

test('bytes from an earlier run are kept, and a server that ignores the range starts the file over', async t => {
  const dir = temp(t)
  const file = join(dir, windowsInstallerName('0.1.8'))
  fs.writeFileSync(file + '.part', installer.subarray(0, 123_456))
  const resumed = await serve(t, ranged(installer))
  await downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [resumed.base] })
  assert.deepEqual(resumed.requests.map(r => r.range), ['bytes=123456-'])
  assert.ok(fs.readFileSync(file).equals(installer))

  fs.rmSync(file)
  fs.writeFileSync(file + '.part', Buffer.alloc(5000, 0xee))
  const whole = await serve(t, (_req, res) => { res.writeHead(200, { 'content-length': installer.length }); res.end(installer) })
  await downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [whole.base] })
  assert.ok(fs.readFileSync(file).equals(installer))
})

test('a CDN without the installer falls back to the website copy', async t => {
  const dir = temp(t)
  const cdn = await serve(t, (_req, res) => { res.writeHead(404); res.end() })
  const site = await serve(t, ranged(installer))
  const file = join(dir, windowsInstallerName('0.1.8'))
  await downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [cdn.base, site.base] })
  assert.equal(cdn.requests.length, 1, 'a missing file is not retried')
  assert.ok(fs.readFileSync(file).equals(installer))
})

test('a file of the wrong size or checksum is never kept under the installer name', async t => {
  const dir = temp(t)
  const file = join(dir, windowsInstallerName('0.1.8'))
  const tampered = Buffer.from(installer); tampered[1000] ^= 1
  const wrong = await serve(t, ranged(tampered))
  await assert.rejects(downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [wrong.base] }), /checksum/)
  assert.equal(fs.existsSync(file), false)
  assert.equal(fs.existsSync(file + '.part'), false)

  const longer = await serve(t, ranged(Buffer.concat([installer, Buffer.alloc(10)])))
  await assert.rejects(downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [longer.base] }), /Different file/)
  // Without a declared length, the bytes past the signed size are refused as they arrive.
  const unsized = await serve(t, (_req, res) => { res.writeHead(200); res.write(installer); res.end(Buffer.alloc(10)) })
  await assert.rejects(downloadFile(file, installer.length, sha256(installer), { ...fast, sources: [unsized.base] }), /Too large/)
  assert.equal(fs.existsSync(file), false)
})

test('a connection that keeps dropping without progress gives up after the retries', async t => {
  const dir = temp(t)
  const { base, requests } = await serve(t, ranged(installer, () => 0))
  const waits: number[] = []
  const file = join(dir, windowsInstallerName('0.1.8'))
  await assert.rejects(downloadFile(file, installer.length, sha256(installer), {
    sources: [base], retries: 3, stallMs: 2000, wait: async ms => { waits.push(ms) },
  }))
  assert.equal(requests.length, 4)
  assert.deepEqual(waits, [1000, 2000, 4000])
})

test('a stalled connection is dropped and resumed', async t => {
  const dir = temp(t)
  let first = true
  const { base, requests } = await serve(t, (req, res) => {
    if (first) { first = false; res.writeHead(200, { 'content-length': installer.length }); res.write(installer.subarray(0, 1000)); return }
    ranged(installer)(req, res)
  })
  const file = join(dir, windowsInstallerName('0.1.8'))
  await downloadFile(file, installer.length, sha256(installer), { sources: [base], wait: async () => {}, stallMs: 200 })
  assert.deepEqual(requests.map(r => r.range), [undefined, 'bytes=1000-'])
  assert.ok(fs.readFileSync(file).equals(installer))
})

test('the downloaded installer stays staged until this version or a newer one is installed', async t => {
  const dir = temp(t)
  const root = join(dir, 'windows')
  const { base } = await serve(t, ranged(installer))
  const r = release('0.1.8')
  const updater = windowsUpdater(root, pem, '0.1.6')
  assert.equal(updater.staged(), undefined)
  // Left from an earlier version: removed.
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(root, windowsInstallerName('0.1.5')), 'old')
  fs.writeFileSync(join(root, windowsInstallerName('0.1.7') + '.part'), 'old')
  const file = await updater.download(r, { ...fast, sources: [base] })
  assert.equal(file, join(root, 'Bohu-win-0.1.8-x64.exe'))
  assert.deepEqual(fs.readdirSync(root).sort(), ['Bohu-win-0.1.8-x64.exe', 'state.json'])
  // After a restart of the app, before the install.
  assert.deepEqual(windowsUpdater(root, pem, '0.1.6').staged(), r)
  // A changed installer is not run.
  const bytes = fs.readFileSync(file); bytes[5] ^= 1; fs.writeFileSync(file, bytes)
  assert.equal(windowsUpdater(root, pem, '0.1.6').staged(), undefined)
  assert.equal(windowsUpdater(root, pem, '0.1.6').take(true), undefined)
  fs.writeFileSync(file, installer)
  // Another key, or an edited state file, is not trusted.
  assert.equal(windowsUpdater(root, releasePublicKey, '0.1.6').staged(), undefined)
  // Once 0.1.8 runs, everything goes.
  assert.equal(windowsUpdater(root, pem, '0.1.8').staged(), undefined)
  assert.deepEqual(fs.readdirSync(root), ['state.json'])
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root, 'state.json'), 'utf8')), {})
  await assert.rejects(windowsUpdater(root, pem, '0.1.8').download(r, { ...fast, sources: [base] }), /newer/)
  await assert.rejects(windowsUpdater(root, pem, '0.1.6').download({ ...r, size: 5 }, { ...fast, sources: [base] }), /newer/)
})

test('automatic installs on quit or start stop after two tries; restarting from the window always installs', async t => {
  const dir = temp(t)
  const root = join(dir, 'windows')
  const { base } = await serve(t, ranged(installer))
  const updater = windowsUpdater(root, pem, '0.1.6')
  assert.equal(updater.take(false), undefined, 'nothing downloaded')
  const file = await updater.download(release('0.1.8'), { ...fast, sources: [base] })
  for (let i = 0; i < automaticTries; i++) assert.equal(windowsUpdater(root, pem, '0.1.6').take(false), file)
  assert.equal(windowsUpdater(root, pem, '0.1.6').take(false), undefined)
  assert.equal(windowsUpdater(root, pem, '0.1.6').take(true), file)
  assert.deepEqual(windowsUpdater(root, pem, '0.1.6').staged()?.version, '0.1.8', 'still offered in the window')
  // A newer release found later starts counting again.
  const next = Buffer.from(installer); next[0] ^= 1
  const newer = await serve(t, ranged(next))
  await updater.download(release('0.1.9', { sha256: sha256(next) }), { ...fast, sources: [newer.base] })
  assert.ok(updater.take(false)?.endsWith('Bohu-win-0.1.9-x64.exe'))
})

test('the installer runs silently as an update, detached, and starts the app again only when asked', () => {
  assert.deepEqual(installArgs(true), ['--updated', '/S', '--force-run'])
  assert.deepEqual(installArgs(false), ['--updated', '/S'])
  const calls: unknown[][] = []
  let unref = 0
  const fake = ((...args: unknown[]) => {
    calls.push(args)
    return Object.assign(new EventEmitter(), { unref: () => { unref++ } })
  }) as unknown as typeof import('node:child_process').spawn
  runInstaller('C:\\Users\\a b\\Bohu-win-0.1.8-x64.exe', true, fake)
  assert.deepEqual(calls, [['C:\\Users\\a b\\Bohu-win-0.1.8-x64.exe', ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }]])
  assert.equal(unref, 1)
})
