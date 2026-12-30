import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { origin, indexName, validVersion, newer, verified, sha256 } from '../../src/main/updates/protocol.ts'
import { publicFile } from './keys.mjs'
import { look, purge, readStored, stat, store } from './storage.mjs'

const prefix = new URL(origin).pathname.slice(1)
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
if (!validVersion(version)) throw Error('Invalid release version')
const dir = fileURLToPath(new URL('../../dist/releases/' + version + '/', import.meta.url))
const pub = readFileSync(publicFile, 'utf8')
const index = readFileSync(join(dir, indexName))
const m = verified(JSON.parse(index), pub)
if (version !== m.version) throw Error('Wrong local version')
const hash = bytes => createHash('sha512').update(bytes).digest('base64')

const right = (bytes, name) => name === indexName ? bytes.equals(index) :
  name === m.file ? bytes.length === m.size && sha256(bytes) === m.sha256 :
  bytes.length === m.fullFile.size && hash(bytes) === m.fullFile.sha512
for (const file of [m.fullFile.fileName, m.file]) {
  if (!right(readFileSync(join(dir, file)), file)) throw Error('Checksum mismatch for ' + file)
}
const previous = stat(prefix + indexName)
if (previous) {
  const live = readStored(prefix + indexName, origin + indexName), old = verified(JSON.parse(live), pub)
  // The very same feed is a run that stopped after this point. Going on lets the later steps finish.
  if (!live.equals(index) && !newer(version, old.version)) throw Error('Version must increase')
}
store(prefix + m.fullFile.fileName, join(dir, m.fullFile.fileName), 'application/octet-stream')
store(prefix + m.file, join(dir, m.file), 'application/zip')
for (const name of [m.fullFile.fileName, m.file]) look(origin + name, bytes => right(bytes, name), { seconds: 240, bytes: m.fullFile.size })
// Publish the mutable pointer only after both immutable files are stored.
if (previous !== stat(prefix + indexName)) throw Error('Feed changed during publication')
store(prefix + indexName, join(dir, indexName), 'application/json', { overwrite: !!previous })
purge([origin + indexName])
look(origin + indexName + '?t=' + Date.now(), bytes => right(bytes, indexName), { tries: 12 })
console.log('Published', version)
