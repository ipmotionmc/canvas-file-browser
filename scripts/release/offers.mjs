// Publishes the list of plugins from other repositories that can be installed (src/main/plugins/offered.ts).
//   npm run plugins:offers                 publishes it
//   npm run plugins:offers -- --serial 2   only when that is its serial, as a tag says
//   npm run plugins:offers -- --dry-run    checks only
// A tag plugin-offers-v2 does it in CI (.github/workflows/plugins.yml).
import { sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { pluginOrigin } from '../../src/main/plugins/catalog.ts'
import { directoryName, parseDirectory, verifyDirectory } from '../../src/main/plugins/directory.ts'
import { directory, offered, own } from '../../src/main/plugins/offered.ts'
import { verifyOffer } from '../../src/main/plugins/offers.ts'
import { pluginKey, pluginsPublicFile } from './keys.mjs'
import { look, purge, readStored, stat, store } from './storage.mjs'

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, serial: { type: 'string' } } })
const dry = values['dry-run'], list = parseDirectory(directory), publicKey = readFileSync(pluginsPublicFile, 'utf8')
if (values.serial && +values.serial !== list.serial) throw Error(`The serial in offered.ts is ${list.serial}, not ${values.serial}`)
for (const { id } of list.plugins) if (own.some(p => p.id === id)) throw Error(id + ' is one of our own plugins')

const key = new URL(pluginOrigin).pathname.slice(1) + directoryName, url = pluginOrigin + directoryName
const read = async address => { const r = await fetch(address + '?t=' + Date.now(), { signal: AbortSignal.timeout(30_000) }); if (r.status === 404) return null; if (!r.ok) throw Error('HTTP ' + r.status + ' ' + address); return r.text() }
const before = dry ? await read(url) : stat(key) && readStored(key, url), current = before ? verifyDirectory(JSON.parse(before), publicKey) : undefined
const same = current?.serial === list.serial
if (current && current.serial > list.serial) throw Error(`List ${current.serial} is already published`)
if (same && JSON.stringify(current) !== JSON.stringify(list)) throw Error(`List ${list.serial} is published with other contents. Raise the serial in offered.ts.`)
// Clients would show a plugin that cannot be installed.
for (const { id, origin, publicKey } of offered) {
  const text = await read(origin + 'index.json')
  if (!text) throw Error(id + ' is not published yet')
  console.log(id, verifyOffer(JSON.parse(text), id, publicKey).releases[0]?.version ?? 'has no version')
}
for (const { id } of current?.plugins ?? []) if (!list.plugins.some(p => p.id === id)) console.log(id, 'is no longer offered')
if (same) console.log('List', list.serial, 'is already published')
else if (dry) console.log('List', list.serial, 'is not published')
else {
  if (execFileSync('git', ['status', '--porcelain', '--', 'src', 'scripts'], { cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8' }).trim()) throw Error('Commit the changes first, so the published list can be found again')
  const signed = JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), pluginKey()).toString('base64') })
  verifyDirectory(JSON.parse(signed), publicKey)
  const work = mkdtempSync(join(tmpdir(), 'bohu-offers-'))
  try {
    writeFileSync(join(work, directoryName), signed)
    store(key, join(work, directoryName), 'application/json; charset=utf-8', { overwrite: true })
  } finally { rmSync(work, { recursive: true, force: true }) }
  purge([url])
  look(url + '?t=' + Date.now(), bytes => bytes.toString() === signed, { tries: 10, pause: 3 })
  console.log('List', list.serial, 'published:', list.plugins.map(p => p.id).join(', '))
}
