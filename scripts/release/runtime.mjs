// Publishes the tools the app installs: the packages listed in src/main/runtime/catalog.ts, then the signed manifest
// clients read to upgrade them, independent of the app's own releases.
//   gh release download rust-v<version> --repo openai/codex -p 'codex-npm-darwin-arm64-<version>.tgz' -p 'codex-npm-win32-x64-<version>.tgz' -D <dir>
//   FFmpeg packages come from scripts/release/ffmpeg-package.mjs.
//   npm run runtime:publish -- <dir> [codex|ffmpeg]     packages in <dir>, then the manifest
//   npm run runtime:publish -- --manifest               the manifest only, once every package is on the CDN
// Each file must match the size and digest pinned in the catalog. Existing package files are never replaced and
// every upload is read back from the CDN. The manifest is signed with the release key and only goes forward:
// raise its serial for any change.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { sign } from 'node:crypto'
import { builtin, manifestName, parseManifest, runtimeOrigin, verifyManifest } from '../../src/main/runtime/catalog.ts'
import { publicFile, signingKey } from './keys.mjs'

const catalog = parseManifest(builtin).tools
const manifestOnly = process.argv[2] === '--manifest'
const bucket = 'oss-xinghan'
const prefix = new URL(runtimeOrigin).pathname.slice(1)
const dir = resolve(manifestOnly ? '.' : process.argv[2] ?? '.')
const only = manifestOnly ? undefined : process.argv[3]
if (only && !(only in catalog)) throw Error('Unknown tool ' + only)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function stat(key) {
  const result = spawnSync('qshell', ['stat', bucket, key], { encoding: 'utf8', timeout: 30000 })
  const info = result.stdout + result.stderr
  if (/no such file/i.test(info) && !result.error) return null
  if (result.status !== 0) throw Error('Storage stat failed for ' + key)
  return Number(info.match(/^Fsize:\s+(\d+)/m)?.[1])
}

for (const [tool, release] of Object.entries(catalog)) {
  if (only && tool !== only || manifestOnly) continue
  for (const [platform, pkg] of Object.entries(release.packages)) {
    const key = prefix + pkg.file
    const local = join(dir, basename(pkg.file))
    const bytes = readFileSync(local)
    if (bytes.length !== pkg.size || sha256(bytes) !== pkg.sha256) throw Error(local + ' does not match the catalog')
    const remote = stat(key)
    if (remote === null) {
      console.log('Uploading', tool, platform, (pkg.size / 1e6).toFixed(0) + ' MB')
      const put = spawnSync('qshell', ['fput', '-t', 'application/gzip', bucket, key, local], { timeout: 1_800_000, stdio: 'inherit' })
      if (put.status !== 0) throw Error('Upload failed for ' + key)
    } else if (remote !== pkg.size) throw Error('A different file is already at ' + key)
    console.log('Verifying', runtimeOrigin + pkg.file)
    // Large reads from the CDN are sometimes cut off; continue where they stopped.
    const copy = join(tmpdir(), 'bohu-runtime-' + process.pid + '-' + basename(pkg.file))
    try {
      execFileSync('curl', ['-fsS', '--retry', '5', '--retry-all-errors', '-C', '-', '--max-time', '1800', '-o', copy, runtimeOrigin + pkg.file])
      const fetched = readFileSync(copy)
      if (fetched.length !== pkg.size || sha256(fetched) !== pkg.sha256) throw Error('CDN copy does not match for ' + key)
    } finally { rmSync(copy, { force: true }) }
  }
}
if (!manifestOnly) console.log('Runtime packages are on the CDN')

// The manifest goes last, so clients never see a version whose files are not there yet.
for (const [tool, release] of Object.entries(catalog))
  for (const pkg of Object.values(release.packages))
    if (stat(prefix + pkg.file) !== pkg.size) throw Error(tool + ' ' + pkg.file + ' is not on the CDN yet: publish its packages first')
const publicKey = readFileSync(publicFile, 'utf8')
const online = (() => {
  try { return execFileSync('curl', ['-fsS', '--max-time', '30', runtimeOrigin + manifestName + '?t=' + Date.now()], { maxBuffer: 65536 }) }
  catch { return null }
})()
if (online) {
  const remote = verifyManifest(JSON.parse(online), publicKey)
  const same = JSON.stringify(remote.tools) === JSON.stringify(builtin.tools)
  if (remote.serial > builtin.serial) throw Error('The CDN has a newer manifest (serial ' + remote.serial + ')')
  if (remote.serial === builtin.serial && !same) throw Error('Raise the serial in catalog.ts: serial ' + remote.serial + ' is already published with other tools')
  if (remote.serial === builtin.serial) { console.log('Manifest serial', remote.serial, 'is already on the CDN'); process.exit(0) }
}
const signature = sign(null, Buffer.from(JSON.stringify(builtin)), signingKey()).toString('base64')
const signed = JSON.stringify({ ...builtin, signature })
verifyManifest(JSON.parse(signed), publicKey)
const file = join(tmpdir(), 'bohu-runtime-manifest-' + process.pid + '.json')
try {
  writeFileSync(file, signed)
  const put = spawnSync('qshell', ['fput', '--overwrite', '-t', 'application/json; charset=utf-8', bucket, prefix + manifestName, file], { timeout: 120000, stdio: 'ignore' })
  if (put.status !== 0) throw Error('Upload failed for ' + manifestName)
  spawnSync('qshell', ['cdnrefresh'], { input: runtimeOrigin + manifestName + '\n', timeout: 30000 })
  // The CDN may serve the old copy for a moment after the purge.
  for (let attempt = 1; ; attempt++) {
    const back = execFileSync('curl', ['-fsS', '--max-time', '30', runtimeOrigin + manifestName + '?t=' + Date.now()], { maxBuffer: 65536 }).toString()
    if (back === signed) break
    if (attempt >= 10) throw Error('CDN still serves another manifest')
    execFileSync('sleep', ['3'])
  }
} finally { rmSync(file, { force: true }) }
console.log('Manifest serial', builtin.serial, 'published:', Object.entries(catalog).map(([tool, r]) => tool + ' ' + r.version).join(', '))
