// Uploads docs/releases (one Markdown file per version and index.json with dates) to the CDN, where the
// app reads the notes of every version someone skips, and checks each file back.
//   npm run changelog:publish
// Notes may be corrected after a release, so files are replaced; the index and changed notes are purged from the CDN cache.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changelogIndex, cleanNotes } from '../../src/core/updates.ts'
import { changelogBase } from '../../src/main/updates/changelog.ts'

const bucket = 'oss-xinghan'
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
  const put = spawnSync('qshell', ['fput', '--overwrite', '-t', type, bucket, prefix + name, join(dir, name)], { timeout: 120000, stdio: 'ignore' })
  if (put.status !== 0) throw Error('Upload failed for ' + name)
}
const refresh = spawnSync('qshell', ['cdnrefresh'], { input: files.map(name => changelogBase + name).join('\n') + '\n', timeout: 30000 })
if (refresh.status !== 0) console.warn('CDN purge failed, checking the public URLs directly')
for (const name of files) {
  const online = execFileSync('curl', ['-fsS', '--retry', '3', '--max-time', '60', changelogBase + name + '?t=' + Date.now()])
  if (!online.equals(readFileSync(join(dir, name)))) throw Error('CDN copy does not match for ' + name)
}
console.log('Changelog on the CDN:', index.map(e => e.version + ' (' + e.date + ')').join(', '))
