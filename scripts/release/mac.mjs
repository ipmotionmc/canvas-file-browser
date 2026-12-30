import { execFileSync } from 'node:child_process'
import { createHash, sign } from 'node:crypto'
import {
  readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync,
  symlinkSync, renameSync, rmSync, cpSync, readdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { buildPayload, shared } from './payload.mjs'
import { build } from 'esbuild'
import { prepareMacBundle } from '../macLauncher.ts'
import { PRODUCT_NAME } from '../../src/core/brand.ts'
import {
  productId, platform, channel, runtime, indexName, installerName, verified, validVersion, sha256,
} from '../../src/main/updates/protocol.ts'
import { publicFile, signingKey } from './keys.mjs'
import { releaseNotes } from './notes.mjs'

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Build on Apple silicon')
const root = fileURLToPath(new URL('../../', import.meta.url))
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json')))
if (!validVersion(version)) throw Error('Use a numeric major.minor.patch version')
const smoke = process.argv.includes('--smoke')
const releases = join(root, 'dist/releases')
mkdirSync(releases, { recursive: true })
const stage = mkdtempSync(join(smoke ? tmpdir() : releases, 'bohu-'))
const image = join(stage, 'image')
const bundle = join(image, PRODUCT_NAME + '.app')
const out = join(stage, 'out')
const asar = join(stage, 'app.asar')
const artifacts = join(stage, 'artifacts')
// Electron downloads its runtime lazily on clean installs.
execFileSync(process.execPath, [join(root, 'node_modules/electron/install.js')], { stdio: 'inherit' })
const electron = readFileSync(join(root, 'node_modules/electron/dist/version'), 'utf8').trim()
const json = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const cmd = (bin, args, options) => execFileSync(bin, args, { cwd: root, stdio: 'inherit', ...options })

async function packageApp() {
  const servers = await buildPayload(root, out, asar, 'darwin-arm64')
  mkdirSync(image)
  const app = prepareMacBundle(root, bundle, version, productId)
  rmSync(join(app, '../default_app.asar'), { force: true })
  json(join(app, 'package.json'), { name, productName: PRODUCT_NAME, version, main: 'index.cjs' })
  copyFileSync(publicFile, join(app, 'update-public.pem'))
  copyFileSync(asar, join(app, 'builtin.asar'))
  await build({ ...shared(root), entryPoints: [join(root, 'src/main/updates/bootstrap.ts')],
    external: ['electron', 'original-fs'], outfile: join(app, 'index.cjs') })
  if (servers) {
    const plugins = join(app, '../plugins')
    cpSync(servers, plugins, { recursive: true })
    // Signing the bundle only seals what is not in one of the usual places, so programs are signed first.
    for (const id of readdirSync(plugins)) cmd('/usr/bin/codesign', ['--force', '--sign', '-', join(plugins, id, JSON.parse(readFileSync(join(plugins, id, 'plugin.json'))).server.run['darwin-arm64'])])
  }
  cmd('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle])
  cmd('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
}

async function release() {
  // Every release says what changed. Clients show it before updating and once afterwards. Branch builds in CI
  // (--prepare-update without a version tag) are not releases and may have none yet.
  const prepare = process.argv.includes('--prepare-update')
  const notes = releaseNotes(root, version, !prepare || process.env.GITHUB_REF?.startsWith('refs/tags/v'))
  const key = prepare ? null : signingKey()
  const url = installerName(version)
  mkdirSync(artifacts)
  symlinkSync('/Applications', join(image, 'Applications'))
  cmd('/usr/bin/hdiutil', ['create', '-volname', PRODUCT_NAME, '-srcfolder', image,
    '-format', 'UDZO', '-fs', 'HFS+', join(artifacts, url)])
  const file = readFileSync(join(artifacts, url))
  const sha512 = createHash('sha512').update(file).digest('base64')
  json(join(stage, 'latest-mac.yml'), {
    version, files: [{ url, size: file.length, sha512 }], releaseDate: new Date().toISOString(),
  })
  json(join(stage, 'ee.json'), { updater: { macos_apple: {
    asarFile: 'app.asar', output: { directory: 'artifacts', zip: 'app.zip', file: 'incremental-latest.json' },
    cleanCache: false, metadata: 'latest-mac.yml', extraResources: [], asarUnpacked: [],
  } } })
  cmd(process.execPath, [join(root, 'node_modules/ee-bin/index.js'), 'updater', '--platform', 'macos_apple',
    '--config', 'ee.json'], { cwd: stage })
  const index = join(artifacts, indexName)
  const info = JSON.parse(readFileSync(index))
  const archive = readFileSync(asar)
  const zip = join(artifacts, info.file)
  const unpacked = execFileSync('/usr/bin/unzip', ['-p', zip, 'app.asar'], { maxBuffer: archive.length + 1 })
  if (!unpacked.equals(archive)) throw Error('EE archive did not round-trip')
  const manifest = { ...info, product: productId, channel, platform, runtime: runtime(electron),
    sha256: sha256(readFileSync(zip)), asarSha256: sha256(archive), asarSize: archive.length, notes }
  if (prepare) {
    rmSync(index)
    json(join(artifacts, 'unsigned.json'), manifest)
    const output = join(root, 'dist/installers')
    mkdirSync(output, { recursive: true })
    for (const name of [url, info.file, 'unsigned.json']) renameSync(join(artifacts, name), join(output, name))
    return
  }
  const signature = sign(null, Buffer.from(JSON.stringify(manifest)), key).toString('base64')
  json(index, verified({ ...manifest, signature }, readFileSync(publicFile, 'utf8')))
  const target = join(releases, version)
  renameSync(artifacts, target)
  console.log(target)
}

try {
  await packageApp()
  if (smoke) console.log(bundle)
  else await release()
} finally {
  if (!smoke) rmSync(stage, { force: true, recursive: true })
}
