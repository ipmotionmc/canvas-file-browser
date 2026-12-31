// Publishes one of our plugins on the CDN, without a release of the application.
//   npm run plugins:publish -- cut                      publishes the version in plugins/cut/plugin.json
//   npm run plugins:publish -- cut --app 0.1.11         also for older applications, back to this version
//   npm run plugins:publish -- cut --dry-run            checks and packs only
//   npm run plugins:publish -- cut --once               does nothing when this version is published already
//   npm run plugins:publish -- cut --withdraw 1.1.0     takes a version back
// A tag plugin-cut-v1.1.0 does it in CI (.github/workflows/plugins.yml).
// The archive goes first and is never replaced, the signed list goes last. Clients read the list every few hours.
import { createHash, sign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { lintManifest, opensOf, requiredPermissions } from '../../src/core/plugins.ts'
import { validVersion } from '../../src/core/macRelease.ts'
import { archiveName, catalogName, MAX_ARCHIVE, pluginOrigin, verifyCatalog } from '../../src/main/plugins/catalog.ts'
import { contents } from '../../src/main/plugins/store.ts'
import { copyPlugins } from '../build-editor.mjs'
import { pluginKey, pluginsPublicFile } from './keys.mjs'
import { pack, withoutRelease, withRelease } from './pluginPackage.mjs'
import { look, purge, readStored, stat, store } from './storage.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const { values, positionals: [id, ...rest] } = parseArgs({ allowPositionals: true, options: { app: { type: 'string' }, 'dry-run': { type: 'boolean' }, once: { type: 'boolean' }, withdraw: { type: 'string' } } })
if (!id || rest.length) throw Error('Usage: plugins:publish -- <plugin> [--app <version>] [--dry-run] [--once] | <plugin> --withdraw <version>')
const app = values.app ?? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
if (!validVersion(app)) throw Error('--app needs a version such as 0.1.11')

const prefix = new URL(pluginOrigin).pathname.slice(1), publicKey = readFileSync(pluginsPublicFile, 'utf8')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const listKey = prefix + catalogName, listUrl = pluginOrigin + catalogName
const current = !values['dry-run'] && stat(listKey) ? verifyCatalog(JSON.parse(readStored(listKey, listUrl)), publicKey) : undefined
if (values.once) {
  const { version } = JSON.parse(readFileSync(join(root, 'plugins', id, 'plugin.json'), 'utf8'))
  if (current?.plugins[id]?.some(r => r.version === version)) { console.log(id, version, 'is already published'); process.exit() }
}
const work = mkdtempSync(join(tmpdir(), 'bohu-plugin-'))
try {
  let release, archive
  if (!values.withdraw) {
    const built = join(work, 'plugins'), dir = join(built, id)
    if (!values['dry-run'] && execFileSync('git', ['status', '--porcelain', '--', 'plugins', 'vendor', 'src', 'scripts'], { cwd: root, encoding: 'utf8' }).trim()) throw Error('Commit the changes first, so the published version can be found again')
    execFileSync(process.execPath, ['--experimental-transform-types', '--import', './tests/register.mjs', '--test', 'tests/plugins.test.mts', 'tests/tablePlugin.test.mts'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
    copyPlugins(built)
    const { digest, files } = await contents(dir)
    const { manifest, problems } = lintManifest(JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')), path => files.has(path))
    if (!manifest || problems.length || manifest.id !== id) throw Error('plugin.json: ' + (problems.join('; ') || 'the id is not ' + id))
    const bytes = pack(dir, id)
    if (bytes.length > MAX_ARCHIVE) throw Error('The archive is larger than clients accept')
    archive = join(work, 'plugin.tgz')
    writeFileSync(archive, bytes)
    release = { version: manifest.version, app, size: bytes.length, sha256: sha256(bytes), content: digest, permissions: requiredPermissions(manifest), opens: opensOf(manifest) }
    console.log(id, release.version, 'for application', app, 'and later,', files.size, 'files,', (bytes.length / 1e6).toFixed(2), 'MB')
  }
  if (values['dry-run']) { console.log('Not published'); process.exitCode = 0 }
  else {
    const key = pluginKey()
    const next = values.withdraw ? withoutRelease(current, id, values.withdraw) : withRelease(current, id, release)
    if (next === current) console.log(id, release.version, 'is already published')
    else {
      if (release) {
        const name = archiveName(id, release.version)
        store(prefix + name, archive, 'application/gzip')
        look(pluginOrigin + name, bytes => sha256(bytes) === release.sha256, { seconds: 600, bytes: release.size })
      }
      const signed = JSON.stringify({ ...next, signature: sign(null, Buffer.from(JSON.stringify(next)), key).toString('base64') })
      verifyCatalog(JSON.parse(signed), publicKey)
      const file = join(work, catalogName)
      writeFileSync(file, signed)
      store(listKey, file, 'application/json; charset=utf-8', { overwrite: true })
      purge([listUrl])
      look(listUrl + '?t=' + Date.now(), bytes => bytes.toString() === signed, { tries: 10, pause: 3 })
      console.log('List', next.serial, 'published:', id, next.plugins[id].map(r => r.version).join(', ') || 'no version left, clients cannot install it')
    }
  }
} finally { rmSync(work, { recursive: true, force: true }) }
