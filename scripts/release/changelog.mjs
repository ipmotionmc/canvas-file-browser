// Uploads docs/releases (one Markdown file per version and index.json with dates) to the CDN, where the
// app reads the notes of every version someone skips.
//   npm run changelog:publish
// Notes may be corrected after a release, so files are replaced; the index and changed notes are purged from the CDN cache.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changelogIndex, cleanNotes } from '../../src/core/updates.ts'
import { changelogBase } from '../../src/main/updates/changelog.ts'
import { look, purge, store } from './storage.mjs'

const prefix = new URL(changelogBase).pathname.slice(1)
const dir = fileURLToPath(new URL('../../docs/releases/', import.meta.url))
const index = changelogIndex(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')))
for (const { version, date } of index) {
  if (!date) throw Error(version + ' has no date in docs/releases/index.json')
  if (!cleanNotes(readFileSync(join(dir, version + '.md'), 'utf8'))) throw Error('docs/releases/' + version + '.md is empty')
}
const files = [...index.map(({ version }) => version + '.md'), 'index.json']
for (const name of files) {
  const type = name.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8'
  store(prefix + name, join(dir, name), type, { overwrite: true })
}
purge(files.map(name => changelogBase + name))
for (const name of files) {
  // Without a connection the others would only wait as well.
  if (!look(changelogBase + name + '?t=' + Date.now(), bytes => bytes.equals(readFileSync(join(dir, name))), { tries: 18 })) break
}
console.log('Changelog on the CDN:', index.map(e => e.version + ' (' + e.date + ')').join(', '))
