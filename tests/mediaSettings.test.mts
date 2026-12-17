import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MediaSettingsStore } from '../src/main/media/settings.ts'
import { CloudMediaProvider } from '../src/main/media/provider.ts'

const vault = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(Buffer.from(value).toString('base64')),
  decryptString: value => Buffer.from(value.toString(), 'base64').toString(),
}
const channel = { imageProvider: 'novita', videoProvider: 'ppio' }
test('key form preserves external configuration, persists only overrides, never echoes a key', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bohu-settings-'))
  t.after(() => rmSync(dir, { force:true, recursive:true }))
  const host = { novita: 'host-only' }
  const open = () => new MediaSettingsStore(dir, host, vault)
  const settings = open()
  const state = settings.save({ ...channel, ppio:'provider-secret' })
  assert.ok(state.saved && state.ppio && state.novita)
  assert.ok(!JSON.stringify(state).includes('provider-secret'))
  assert.ok(!vault.decryptString(readFileSync(settings.path)).includes('host-only'))
  assert.equal(statSync(settings.path).mode & 0o777, 0o600)
  const fresh = open()
  assert.equal(fresh.credentials.ppio, 'provider-secret')
  assert.equal(fresh.save({ ...channel, storage: { bucket: 'incomplete' } }).error, 'invalid')
  assert.equal(fresh.save({ ...channel, ppio: 'bad\nkey' }).error, 'invalid')
  assert.equal(fresh.credentials.ppio, 'provider-secret')
  const storage = { accountId: 'a'.repeat(32), accessKeyId: 'access-id', secretAccessKey: 'secret-key', bucket:'bohu' }
  fresh.save({ ...channel, storage })
  assert.ok(new CloudMediaProvider(open().credentials).capabilities().references)
  fresh.save(null)
  assert.deepEqual(open().credentials, host)
})

test('unavailable vault never falls back to plain text or overwrites unreadable keys', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bohu-vault-'))
  t.after(() => rmSync(dir, { force:true, recursive:true }))
  const locked = { ...vault, isEncryptionAvailable: () => false }
  const patch = { ...channel, novita:'example-key' }
  assert.equal(new MediaSettingsStore(dir, {}, locked).save(patch).error, 'storage')
  const ready = new MediaSettingsStore(dir, {}, vault)
  assert.ok(ready.save(patch).saved)
  const other = new MediaSettingsStore(dir, {}, locked)
  assert.ok(other.status().locked)
  assert.equal(other.save({ ...channel, novita:'replaced-key' }).error, 'storage')
  assert.equal(new MediaSettingsStore(dir, {}, vault).credentials.novita, 'example-key')
})
