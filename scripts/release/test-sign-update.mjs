// Exercise the exact tag signer using a throwaway key and copy-on-write metadata.
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { indexName, installerName, verified, zipName } from '../../src/main/updates/protocol.ts'

const root = mkdtempSync(join(tmpdir(), 'bohu-sign-test-'))
try {
  const { version } = JSON.parse(readFileSync('package.json'))
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pem = publicKey.export({ type: 'spki', format: 'pem' })
  const dist = join(root, 'dist/installers')
  mkdirSync(dist, { recursive: true })
  mkdirSync(join(root, 'scripts/release'), { recursive: true })
  writeFileSync(join(root, 'scripts/release/update-public.pem'), pem)
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version }))
  for (const file of [installerName(version), zipName(version)]) symlinkSync(resolve('dist/installers', file), join(dist, file))
  const sign = (tag, data) => {
    writeFileSync(join(dist, 'unsigned.json'), JSON.stringify(data))
    execFileSync(process.execPath, ['--experimental-transform-types', '--import', resolve('scripts/register-types.mjs'),
      resolve('scripts/release/sign-update.mjs')], {
      cwd: root, stdio: 'pipe',
      env: { PATH: process.env.PATH, GITHUB_REF: 'refs/tags/' + tag,
        BOHU_UPDATE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) },
    })
  }
  const data = JSON.parse(readFileSync('dist/installers/unsigned.json'))
  assert.throws(() => sign('different-version', data), /Unexpected tag/)
  assert.throws(() => sign('v' + version, { ...data, sha256: '0'.repeat(64) }), /Artifact verification failed/)
  sign('v' + version, data)
  assert.equal(verified(JSON.parse(readFileSync(join(dist, indexName))), pem).version, version)
  console.log('Test-key signing and negative checks passed')
} finally {
  rmSync(root, { force: true, recursive: true })
}
