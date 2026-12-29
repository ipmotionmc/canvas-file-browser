import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateKeyPairSync, sign } from 'node:crypto'
import { downloadMeter } from '../src/main/updates/meter.ts'
import { startChecks } from '../src/main/updates/schedule.ts'
import { updateStore } from '../src/main/updates/store.ts'
import {
  channel, installerName, newer, platform, productId, runtime, sha256, verified, zipName,
  type Manifest,
} from '../src/main/updates/protocol.ts'
import { changelogIndex, changelogRange, cleanNotes, downloadAmounts, justUpdated, noteItems, notesBody, NOTES_LIMIT } from '../src/core/updates.ts'
import { remoteChangelog } from '../src/main/updates/changelog.ts'
import { createServer } from 'node:http'
import { latest, windowsPreferences } from '../src/main/updates/windows.ts'
import { releaseDate, releaseNotes } from '../scripts/release/notes.mjs'

const keys = generateKeyPairSync('ed25519')
const base = {
  version: '0.1.0', runtime: runtime('44.0.0'),
  publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }) as string,
}
const payload = Buffer.from('verified EE archive')
function signed(version: string, overrides: Partial<Manifest> = {}): Manifest {
  const data = {
    version, file: zipName(version), size: 22, sha1: '', force: false,
    fullFile: { fileName: installerName(version), size: 512, sha512: '' },
    product: productId, channel, platform, runtime: base.runtime, releaseDate: '2026-12-17',
    sha256: sha256(Buffer.from('zip')), asarSize: payload.length, asarSha256: sha256(payload), ...overrides,
  }
  return { ...data, signature: sign(null, Buffer.from(JSON.stringify(data)), keys.privateKey).toString('base64') }
}

test('one startup check and every 30 minutes afterwards', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let calls = 0
  startChecks(() => calls++)
  t.mock.timers.tick(4999)
  assert.equal(calls, 0)
  t.mock.timers.tick(1)
  assert.equal(calls, 1)
  for (let i = 2; i <= 4; ++i) {
    t.mock.timers.tick(1_799_999)
    assert.equal(calls, i - 1)
    t.mock.timers.tick(1)
    assert.equal(calls, i)
  }
})

test('EE manifest rejects tampering, cross-product, malformed paths, oversized files and bad versions', () => {
  const m = signed('0.1.1')
  assert.deepEqual(verified(m, base.publicKey), m)
  assert.throws(() => verified({ ...m, version: '0.1.2' }, base.publicKey))
  for (const patch of [{ channel: 'other' }, { product: 'xinghan' }, { file: '../app.zip' }, { size: 1e10 }])
    assert.throws(() => verified(signed('0.1.1', patch), base.publicKey))
  assert.ok(newer('0.1.10', '0.1.9'))
  for (const version of ['0.01.1','0.2.3/../','0.0.9','0.1.0'])
    assert.equal(newer(version, '0.1.0'), false)
})

test('preferences persist, updates activate on restart and unconfirmed launches roll back once', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'bohu-updates-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const open = () => updateStore(fs, dir, base)
  const first = open()
  assert.equal(first.automatic, true)
  first.setAutomatic(false)
  assert.equal(open().automatic, false)
  for (const invalid of [signed('0.0.9'), signed('0.1.1',{runtime:'different'}),signed('0.1.1',{force:true})])
    assert.throws(() => first.stage(invalid, payload))
  assert.throws(() => first.stage(signed('0.1.1'), Buffer.alloc(payload.length)))
  first.stage(signed('0.1.1'), payload)
  assert.equal(first.version, '0.1.0')
  const trial = open()
  assert.equal(trial.version, '0.1.1')
  trial.ready()
  const stable = open()
  assert.equal(stable.version, '0.1.1')
  stable.stage(signed('0.1.2'), payload)
  assert.equal(open().version, '0.1.2')
  const fallback = open()
  assert.equal(fallback.version, '0.1.1')
  assert.equal(fallback.rejected, '0.1.2')
  assert.equal(fallback.automatic, false)
  fallback.ready()
  fs.writeFileSync(fallback.path!, 'modified')
  assert.equal(open().version, base.version)
})

test('release notes are signed with the update, and a release without them cannot be built', t => {
  const notes = '# 唐伯虎 0.1.1\n\n- 审阅视频时可以圈出问题\n- 粘贴截图\n'
  const m = signed('0.1.1', { notes })
  assert.equal(verified(m, base.publicKey).notes, notes)
  assert.throws(() => verified({ ...m, notes: '换掉的说明' }, base.publicKey), /signature/)
  for (const bad of [42, 'x'.repeat(NOTES_LIMIT + 1)]) assert.throws(() => verified(signed('0.1.1', { notes: bad as string }), base.publicKey))
  assert.deepEqual(noteItems(notes), ['审阅视频时可以圈出问题', '粘贴截图'])
  assert.deepEqual(noteItems('1. 第一\n2、第二\n* 第三\n普通一行'), ['第一', '第二', '第三', '普通一行'])
  assert.equal(cleanNotes(' \r\n- a\r\n'), '- a')
  assert.equal(cleanNotes('  '), undefined)

  const root = fs.mkdtempSync(join(tmpdir(), 'bohu-notes-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.equal(releaseNotes(root, '0.1.1'), undefined)
  assert.throws(() => releaseNotes(root, '0.1.1', true), /docs\/releases\/0\.1\.1\.md/)
  fs.mkdirSync(join(root, 'docs/releases'), { recursive: true })
  fs.writeFileSync(join(root, 'docs/releases/0.1.1.md'), notes)
  assert.throws(() => releaseNotes(root, '0.1.1', true), /index\.json/, 'a release needs its date too')
  assert.equal(releaseNotes(root, '0.1.1'), notes.trim())
  fs.writeFileSync(join(root, 'docs/releases/index.json'), JSON.stringify([{ version: '0.1.1', date: '2026-12-28' }]))
  assert.equal(releaseNotes(root, '0.1.1', true), notes.trim())
  assert.equal(releaseDate(root, '0.1.1'), '2026-12-28')
})

test('what changed is shown once after a newer version takes effect, not on a fresh install', () => {
  assert.equal(justUpdated('0.1.5', '0.1.4', false), true)
  assert.equal(justUpdated('0.1.5', '0.1.5', true), false)
  assert.equal(justUpdated('0.1.4', '0.1.5', true), false, 'a rollback is not announced')
  assert.equal(justUpdated('0.1.5', null, true), true, 'someone who used an older version without the record')
  assert.equal(justUpdated('0.1.5', null, false), false, 'a new install')
})

test('Windows learns a newer version and its notes from the website, and remembers whether to check', t => {
  assert.deepEqual(latest({ version: '0.1.5', size: 1, sha256: 'x', notes: '- 新功能' }, '0.1.4'), { version: '0.1.5', notes: '- 新功能' })
  assert.deepEqual(latest({ version: '0.1.5' }, '0.1.4'), { version: '0.1.5' })
  assert.equal(latest({ version: '0.1.4', notes: 'x' }, '0.1.4'), undefined)
  for (const bad of [null, { version: '0.1.5/../x' }, { version: '0.1.5', notes: 7 }]) assert.throws(() => latest(bad, '0.1.4'))

  const dir = fs.mkdtempSync(join(tmpdir(), 'bohu-win-updates-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'updates')
  assert.equal(windowsPreferences(root).automatic, true)
  windowsPreferences(root).setAutomatic(false)
  assert.equal(windowsPreferences(root).automatic, false)
})

test('the changelog lists every version someone skips, newest first, and fetching it never holds up an update', async t => {
  const index = changelogIndex(['0.1.3', { version: '0.1.5', date: '2026-12-28' }, { version: '0.1.4', date: '2026-12-18' }, '0.1.6'])
  assert.deepEqual(changelogRange(index, '0.1.3', '0.1.5').map(e => e.version), ['0.1.5', '0.1.4'])
  assert.deepEqual(changelogRange(index, null, '0.1.4').map(e => e.version), ['0.1.4', '0.1.3'])
  assert.deepEqual(changelogRange(index, '0.1.5', '0.1.5'), [])
  for (const bad of [{}, [{ version: '1' }], [{ version: '0.1.1', date: 'yesterday' }]]) assert.throws(() => changelogIndex(bad))
  assert.equal(notesBody('# 唐伯虎 0.1.5\n\n- 🎬 审阅视频'), '- 🎬 审阅视频')

  const files: Record<string, string> = {
    'index.json': JSON.stringify([{ version: '0.1.4', date: '2026-12-18' }, { version: '0.1.5', date: '2026-12-28' }, { version: '0.1.6', date: '2027-01-05' }]),
    '0.1.5.md': '# 0.1.5\n- 粘贴截图', '0.1.6.md': '# 0.1.6\n- unsigned copy',
  }
  const server = createServer((req, res) => {
    const body = files[new URL(req.url!, 'http://x').pathname.slice(1)]
    res.writeHead(body ? 200 : 404).end(body)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
  const entries = await remoteChangelog('0.1.4', '0.1.6', '- 🔔 signed', base)
  assert.deepEqual(entries, [
    { version: '0.1.6', date: '2027-01-05', notes: '- 🔔 signed' },
    { version: '0.1.5', date: '2026-12-28', notes: '# 0.1.5\n- 粘贴截图' },
  ], 'the new version keeps its signed notes')
  assert.equal(await remoteChangelog('0.1.4', '0.1.6', undefined, 'http://127.0.0.1:1/'), undefined)
  delete files['index.json']
  assert.equal(await remoteChangelog('0.1.4', '0.1.6', '- x', base), undefined)
})

test('a download reports how far, how much and how fast, and a stall brings the speed to zero', async t => {
  let clock = 0
  const seen: import('../src/core/updates.ts').Download[] = []
  t.mock.timers.enable({ apis: ['setInterval'] })
  const meter = downloadMeter(state => seen.push(state), () => clock)
  const mb = 1024 * 1024, total = 120 * mb
  // 20 MB were already there from an earlier try, so they are progress but not speed.
  meter.add(20 * mb, total)
  assert.deepEqual(seen.at(-1), { progress: 16, received: 20 * mb, total, speed: 0 })
  for (let i = 1; i <= 42; i++) { clock += 100; meter.add((20 + i) * mb, total) }
  assert.equal(seen.at(-1)!.speed, 10 * mb)
  assert.ok(seen.length < 20, 'a few updates a second are enough')
  assert.deepEqual(downloadAmounts(seen.at(-1)!), { size: '62.0 / 120 MB', speed: '10.0 MB/s', seconds: 6 })
  clock += 4000; t.mock.timers.tick(1000)
  assert.equal(seen.at(-1)!.speed, 0)
  assert.equal(downloadAmounts(seen.at(-1)!).seconds, undefined)
  // Starting over from another source never shows a negative speed.
  meter.add(0, total); clock += 1000; meter.add(512 * 1024, total)
  assert.equal(downloadAmounts(seen.at(-1)!).speed, '512 KB/s')
  meter.add(total, total)
  assert.equal(seen.at(-1)!.progress, 100)
  const count = seen.length
  meter.stop(); t.mock.timers.tick(5000)
  assert.equal(seen.length, count)
})
