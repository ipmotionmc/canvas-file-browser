import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateKeyPairSync, sign } from 'node:crypto'
import { startChecks } from '../src/main/updates/schedule.ts'
import { updateStore } from '../src/main/updates/store.ts'
import {
  channel, installerName, newer, platform, productId, runtime, sha256, verified, zipName,
  type Manifest,
} from '../src/main/updates/protocol.ts'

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
