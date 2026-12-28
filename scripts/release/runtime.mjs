// Publishes a new version of a tool the app installs, without touching the app's code. Clients read the signed
// manifest on the CDN and upgrade what they installed.
//   npm run runtime:publish -- codex <version>           downloads OpenAI's npm platform packages from GitHub
//   npm run runtime:publish -- ffmpeg <version> <dir>    packages from scripts/release/ffmpeg-package.mjs
//   npm run runtime:publish -- --manifest                (re)publishes the current manifest only
// The new manifest is the one on the CDN (or the app's own when there is none) with that tool replaced and the
// serial raised by one. Packages are checked against their published digests, uploaded once and never replaced,
// and read back from the CDN; the manifest goes last, signed with the release key.
import { createHash, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { builtin, manifestName, parseManifest, runtimeOrigin, verifyManifest } from '../../src/main/runtime/catalog.ts'
import { publicFile, signingKey } from './keys.mjs'

const bucket = 'oss-xinghan'
const prefix = new URL(runtimeOrigin).pathname.slice(1)
const publicKey = readFileSync(publicFile, 'utf8')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const [tool, version, from] = process.argv.slice(2)
const manifestOnly = tool === '--manifest'
if (!manifestOnly && !['codex', 'ffmpeg'].includes(tool)) throw Error('Usage: runtime:publish -- codex <version> | ffmpeg <version> <dir> | --manifest')
if (!manifestOnly && !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/.test(version ?? '')) throw Error('Give the version to publish')
if (tool === 'ffmpeg' && !from) throw Error('Give the folder with the ffmpeg-<version>-<platform>.tgz files')

function stat(key) {
  const result = spawnSync('qshell', ['stat', bucket, key], { encoding: 'utf8', timeout: 30000 })
  const info = result.stdout + result.stderr
  if (/no such file/i.test(info) && !result.error) return null
  if (result.status !== 0) throw Error('Storage stat failed for ' + key)
  return Number(info.match(/^Fsize:\s+(\d+)/m)?.[1])
}
function onlineManifest() {
  const result = spawnSync('curl', ['-sS', '--max-time', '30', '-w', '\n%{http_code}', runtimeOrigin + manifestName + '?t=' + Date.now()], { encoding: 'utf8', maxBuffer: 65536 })
  const lines = result.stdout.trimEnd().split('\n'), code = lines.pop()
  if (code === '404') return null
  if (result.status !== 0 || code !== '200') throw Error('Cannot read the published manifest (' + code + ')')
  return verifyManifest(JSON.parse(lines.join('\n')), publicKey)
}

// What is published now: the CDN's manifest, or the app's own before the first publish.
const online = onlineManifest()
const base = online && online.serial >= builtin.serial ? online : builtin
let next = base
const work = mkdtempSync(join(tmpdir(), 'bohu-runtime-'))
try {
  if (!manifestOnly) {
    // Each platform keeps its archive layout from the current manifest; only the version, files and digests change.
    const packages = {}
    const assets = tool === 'codex'
      ? JSON.parse(execFileSync('gh', ['release', 'view', 'rust-v' + version, '--repo', 'openai/codex', '--json', 'assets'], { encoding: 'utf8' })).assets
      : []
    for (const [platform, current] of Object.entries(base.tools[tool].packages)) {
      const name = tool === 'codex' ? 'codex-npm-' + platform + '-' + version + '.tgz' : 'ffmpeg-' + version + '-' + platform + '.tgz'
      let local = join(resolve(from ?? work), name)
      if (tool === 'codex') {
        const digest = assets.find(a => a.name === name)?.digest?.replace(/^sha256:/, '')
        if (!digest) throw Error('GitHub has no digest for ' + name)
        console.log('Downloading', name, 'from GitHub')
        execFileSync('gh', ['release', 'download', 'rust-v' + version, '--repo', 'openai/codex', '-p', name, '-D', work, '--clobber'], { stdio: 'inherit' })
        local = join(work, name)
        if (sha256(readFileSync(local)) !== digest) throw Error(name + ' does not match the digest GitHub publishes')
      }
      const bytes = readFileSync(local)
      const pkg = { ...current, file: tool + '/' + version + '/' + name, size: bytes.length, sha256: sha256(bytes), ...(tool === 'ffmpeg' && { root: 'ffmpeg-' + version + '/' }) }
      packages[platform] = pkg
      const key = prefix + pkg.file
      const remote = stat(key)
      if (remote === null) {
        console.log('Uploading', name, (pkg.size / 1e6).toFixed(0) + ' MB')
        const put = spawnSync('qshell', ['fput', '-t', 'application/gzip', bucket, key, local], { timeout: 1_800_000, stdio: 'inherit' })
        if (put.status !== 0) throw Error('Upload failed for ' + key)
      } else if (remote !== pkg.size) throw Error('A different file is already at ' + key)
      // Large reads from the CDN are sometimes cut off; continue where they stopped.
      const copy = join(work, name + '.cdn')
      execFileSync('curl', ['-fsS', '--retry', '5', '--retry-all-errors', '-C', '-', '--max-time', '1800', '-o', copy, runtimeOrigin + pkg.file])
      if (sha256(readFileSync(copy)) !== pkg.sha256) throw Error('CDN copy does not match for ' + key)
      console.log('On the CDN:', runtimeOrigin + pkg.file)
    }
    const tools = { ...base.tools, [tool]: { version, packages } }
    if (JSON.stringify(tools) === JSON.stringify(base.tools) && online) { console.log(tool, version, 'is already the published version'); process.exit(0) }
    next = parseManifest({ ...base, serial: base.serial + 1, tools })
  }

  // The manifest goes last, so clients never see a version whose files are not there yet.
  for (const [name, release] of Object.entries(next.tools))
    for (const pkg of Object.values(release.packages))
      if (stat(prefix + pkg.file) !== pkg.size) throw Error(name + ' ' + pkg.file + ' is not on the CDN')
  if (online && online.serial > next.serial) throw Error('The CDN has a newer manifest (serial ' + online.serial + ')')
  if (online && online.serial === next.serial) { console.log('Manifest serial', next.serial, 'is already on the CDN'); process.exit(0) }
  const signed = JSON.stringify({ ...next, signature: sign(null, Buffer.from(JSON.stringify(next)), signingKey()).toString('base64') })
  verifyManifest(JSON.parse(signed), publicKey)
  const file = join(work, manifestName)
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
  console.log('Manifest serial', next.serial, 'published:', Object.entries(next.tools).map(([name, r]) => name + ' ' + r.version).join(', '))
} finally { rmSync(work, { recursive: true, force: true }) }
