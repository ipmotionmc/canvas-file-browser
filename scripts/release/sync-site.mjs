// The CDN doesn't offer CORS for the update manifest. Mirror only the signed
// version and size to the static site, never a URL supplied by an upload.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { indexName, newer, origin, verified } from '../../src/main/updates/protocol.ts'
import { publicFile } from './keys.mjs'

const read = url => execFileSync('curl', ['-fsS', '--max-time', '30', '--retry', '2', url + '?t=' + Date.now()], { maxBuffer: 32768 })
const m = verified(JSON.parse(read(origin + indexName)), readFileSync(publicFile, 'utf8'))
const file = new URL('../../website/mac-release.json', import.meta.url)
const current = JSON.parse(readFileSync(file))
const size = m.fullFile.size
if (!Number.isSafeInteger(size) || size <= 0 || newer(current.version, m.version)) throw Error('Invalid website release')
const data = JSON.stringify({ version: m.version, size }) + '\n'
execFileSync('/bin/bash', [fileURLToPath(new URL('./sync-site.sh', import.meta.url)), m.version], { input: data })
if (read('https://www.shinghan.com/canvas/mac-release.json').toString() !== data)
  throw Error('Published website release mismatch. Retry npm run mac:sync-site.')
writeFileSync(file, data)
console.log('Website download updated to', m.version)
