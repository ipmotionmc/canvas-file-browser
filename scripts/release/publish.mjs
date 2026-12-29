import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { origin, indexName, validVersion, newer, verified, sha256 } from '../../src/main/updates/protocol.ts'
import { publicFile } from './keys.mjs'

const bucket = 'oss-xinghan'
const prefix = new URL(origin).pathname.slice(1)
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
if (!validVersion(version)) throw Error('Invalid release version')
const dir = fileURLToPath(new URL('../../dist/releases/' + version + '/', import.meta.url))
const pub = readFileSync(publicFile, 'utf8')
const index = readFileSync(join(dir, indexName))
const m = verified(JSON.parse(index), pub)
if (version !== m.version) throw Error('Wrong local version')
const hash = bytes => createHash('sha512').update(bytes).digest('base64')

function check(bytes, name) {
  if (name === indexName ? !bytes.equals(index) :
      name === m.file ? bytes.length !== m.size || sha256(bytes) !== m.sha256 :
      bytes.length !== m.fullFile.size || hash(bytes) !== m.fullFile.sha512)
    throw Error('Checksum mismatch for ' + name)
}
function stat(name) {
  const result = spawnSync('qshell', ['stat', bucket, prefix + name], { encoding: 'utf8', timeout: 30000 })
  const info = result.stdout + result.stderr
  if (/no such file/i.test(info) && !result.error) return null
  if (result.status !== 0 || !info.trim()) throw Error('Storage stat failed for ' + name)
  const tag = info.match(/^Etag:\s+(\S+)/m)?.[1]
  if (!tag) throw Error('Missing storage etag')
  return tag
}
function fetchRelease(name) {
  const url = origin + name + (name === indexName ? '?t=' + Date.now() : '')
  return execFileSync('curl', ['-fsS', '--retry', '2', '--max-time', '240', url],
    { maxBuffer: name === indexName ? 32768 : m.fullFile.size + 1024 })
}
function upload(name, type, overwrite = false) {
  const local = join(dir, name)
  const tag = execFileSync('qshell', ['qetag', local], { encoding: 'utf8' }).trim()
  const info = stat(name)
  if (info && info !== tag && !overwrite) throw Error('Remote file conflict for ' + name)
  if (info !== tag) {
    console.log('Uploading', name)
    const result = spawnSync('qshell', ['fput', '-t', type, ...(overwrite ? ['--overwrite'] : []),
      bucket, prefix + name, local], { timeout: 600000, stdio: 'ignore' })
    if (result.status !== 0) throw Error('Upload failed for ' + name)
  }
  if (stat(name) !== tag) throw Error('Qiniu etag mismatch for ' + name)
  if (overwrite) {
    const refresh = spawnSync('qshell', ['cdnrefresh'], { input: origin + name + '\n', timeout: 30000 })
    if (refresh.status !== 0) console.warn('CDN purge failed, checking the public URL directly')
  }
  console.log('Verifying', origin + name)
  // A replaced file can still be served from the CDN's old copy for a while after the purge.
  for (let left = overwrite ? 12 : 0; ; left--) {
    try { return check(fetchRelease(name), name) }
    catch (error) { if (!left) throw error }
    execFileSync('sleep', ['10'])
  }
}
for (const file of [m.fullFile.fileName, m.file]) check(readFileSync(join(dir, file)), file)
const previous = stat(indexName)
if (previous) {
  const live = fetchRelease(indexName), old = verified(JSON.parse(live), pub)
  // The very same feed is a run that stopped after this point. Going on lets the later steps finish.
  if (!live.equals(index) && !newer(version, old.version)) throw Error('Version must increase')
}
upload(m.fullFile.fileName, 'application/octet-stream')
upload(m.file, 'application/zip')
// Publish the mutable pointer only after verifying both immutable files on the public CDN.
const now = stat(indexName)
if (previous !== now) throw Error('Feed changed during publication')
upload(indexName, 'application/json', !!previous)
console.log('Published', version)
