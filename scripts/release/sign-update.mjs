// Runs in a separate tag-only runner without npm install, packaging tools or release hosts.
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { indexName, installerName, validVersion, verified, sha256, zipName, maxArchive } from '../../src/main/updates/protocol.ts'

const { version } = JSON.parse(readFileSync('package.json'))
if (!validVersion(version) || process.env.GITHUB_REF !== 'refs/tags/v' + version) throw Error('Unexpected tag')
const dir = 'dist/installers/'
const key = createPrivateKey(process.env.BOHU_UPDATE_PRIVATE_KEY)
delete process.env.BOHU_UPDATE_PRIVATE_KEY
const manifest = JSON.parse(readFileSync(dir + 'unsigned.json'))
if (manifest.version !== version || 'signature' in manifest) throw Error('Unexpected manifest')
const dmg = readFileSync(dir + installerName(version))
const zip = dir + zipName(version)
const archive = execFileSync('unzip', ['-p', zip, 'app.asar'], { maxBuffer: maxArchive })
if (manifest.fullFile.size !== dmg.length ||
    manifest.fullFile.sha512 !== createHash('sha512').update(dmg).digest('base64') ||
    manifest.sha256 !== sha256(readFileSync(zip)) || manifest.asarSize !== archive.length ||
    manifest.asarSha256 !== sha256(archive)) throw Error('Artifact verification failed')
const signature = sign(null, Buffer.from(JSON.stringify(manifest)), key).toString('base64')
const index = verified({ ...manifest, signature }, readFileSync('scripts/release/update-public.pem', 'utf8'))
writeFileSync(dir + indexName, JSON.stringify(index, null, 2) + '\n', { flag: 'wx' })
