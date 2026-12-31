import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { FileVault } from '../src/main/vault.ts'
import { MediaSettingsStore } from '../src/main/media/settings.ts'

const temp = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), 'bohu-vault-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return dir
}

// What the Keychain-backed safeStorage did before; counts how often it is asked.
function keychain() {
  const asked = { n: 0 }
  return {
    asked,
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from('kc:' + v),
    decryptString: (b: Buffer) => { asked.n++; return b.toString().replace(/^kc:/, '') },
  }
}

test("secrets are sealed with the app's own key, readable only by this user", t => {
  const dir = temp(t), vault = new FileVault(dir)
  const sealed = vault.encryptString('bd_secret-token')
  assert.ok(!sealed.toString('latin1').includes('bd_secret'))
  assert.equal(new FileVault(dir).decryptString(sealed), 'bd_secret-token', 'the same key after a restart')
  assert.equal(statSync(join(dir, '.secrets.key')).mode & 0o777, 0o600)
  const changed = Buffer.from(sealed)
  changed[changed.length - 1] ^= 1
  assert.throws(() => vault.decryptString(changed), 'a changed byte is refused')
  assert.throws(() => new FileVault(temp(t)).decryptString(sealed), 'another key cannot read it')
})

test('what the Keychain kept is read through it once, then kept with the own key', t => {
  const dir = temp(t), kc = keychain()
  writeFileSync(join(dir, '.media-keys.enc'), kc.encryptString(JSON.stringify({ imageProvider: 'novita', videoProvider: 'ppio', novita: 'example-key-1' })))
  const first = new MediaSettingsStore(dir, {}, new FileVault(dir, kc))
  assert.equal(first.credentials.novita, 'example-key-1')
  assert.equal(kc.asked.n, 1)
  assert.ok(readFileSync(join(dir, '.media-keys.enc')).subarray(0, 4).equals(Buffer.from('bv1:')), 'written again with the own key')
  const again = new MediaSettingsStore(dir, {}, new FileVault(dir, kc))
  assert.equal(again.credentials.novita, 'example-key-1')
  assert.equal(kc.asked.n, 1, 'the Keychain is not asked a second time')
})

test('each plugin gets a key of its own, the same after a restart', t => {
  const dir = temp(t), vault = new FileVault(dir), key = vault.derive('plugin a')
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.equal(new FileVault(dir).derive('plugin a'), key)
  assert.notEqual(vault.derive('plugin b'), key)
  assert.notEqual(new FileVault(temp(t)).derive('plugin a'), key)
})
