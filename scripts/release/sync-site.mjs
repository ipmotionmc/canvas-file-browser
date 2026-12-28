// Promote immutable artifacts only after validating the signed Mac feed or the CI checksum.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { indexName, newer, origin, verified, validVersion, sha256 } from '../../src/main/updates/protocol.ts'
import { publicFile, signingKey } from './keys.mjs'
import { signWindowsRelease, verifyWindowsRelease } from '../../src/main/updates/windowsInstaller.ts'
import { releaseDate, releaseNotes } from './notes.mjs'

const read = url => execFileSync('curl', ['-fsS', '--max-time', '30', '--retry', '2', url + '?t=' + Date.now()], { maxBuffer: 32768 })
const platform = process.argv[2] === 'windows' ? 'windows' : 'mac'
const file = new URL('../../website/' + platform + '-release.json', import.meta.url)
const current = JSON.parse(readFileSync(file))
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))
if (!validVersion(version) || newer(current.version, version)) throw Error('Invalid website version')
const winName = 'Bohu-win-' + version + '-x64.exe'
const m = platform === 'mac' ? verified(JSON.parse(read(origin + indexName)), readFileSync(publicFile, 'utf8')) : null
// Read the release key before anything is uploaded, so a missing key changes nothing.
const releaseKey = m ? null : signingKey()
const binary = m ? resolve('dist/releases', version, m.fullFile.fileName) : resolve(process.argv[3] || 'dist/installers/' + winName)
const bytes = readFileSync(binary)
const size = bytes.length
const hash = sha256(bytes)
if (m) {
  if (version !== m.version || size !== m.fullFile.size || createHash('sha512').update(bytes).digest('base64') !== m.fullFile.sha512)
    throw Error('Mac installer does not match the signed feed')
} else {
  const sums = readFileSync(join(dirname(binary), 'SHA256SUMS'), 'utf8').trim().split(/\s+\*?/)
  if (basename(binary) !== winName || size < 1024 || bytes.toString('ascii', 0, 2) !== 'MZ' ||
      sums.length !== 2 || sums[0] !== hash || sums[1] !== winName) throw Error('Expected Windows CI artifact with SHA256SUMS')
}
if (version === current.version && current.sha256 && current.sha256 !== hash) throw Error('Use a new version for a different binary')
// The download page sends people to the CDN (through the site's /api/download redirect, which is counted).
// The Mac installer is already there with its updates; the Windows one goes up beside it, once, and is read back.
if (!m) {
  const key = 'bohu/beta/windows-x64/' + winName, url = 'https://oss.zqyd.setbug.com/' + key
  const stat = spawnSync('qshell', ['stat', 'oss-xinghan', key], { encoding: 'utf8', timeout: 30000 })
  const missing = /no such file/i.test(stat.stdout + stat.stderr)
  if (!missing && stat.status !== 0) throw Error('Storage stat failed for ' + key)
  if (missing) {
    console.log('Uploading', winName, 'to the CDN')
    const put = spawnSync('qshell', ['fput', '-t', 'application/vnd.microsoft.portable-executable', 'oss-xinghan', key, binary], { timeout: 1_800_000, stdio: 'inherit' })
    if (put.status !== 0) throw Error('Upload failed for ' + key)
  }
  const copy = binary + '.cdn'
  try {
    execFileSync('curl', ['-fsS', '--retry', '5', '--retry-all-errors', '-C', '-', '--max-time', '1800', '-o', copy, url])
    if (sha256(readFileSync(copy)) !== hash) throw Error('CDN copy does not match for ' + key)
  } finally { rmSync(copy, { force: true }) }
}
// The Windows app downloads and runs the installer named here, so its release is signed with the release key
// (bound to Windows installers of this app). Older Windows apps read only the version and notes and ignore the rest.
const repo = fileURLToPath(new URL('../../', import.meta.url))
const notes = m ? m.notes : releaseNotes(repo, version)
const date = releaseDate(repo, version)
const fields = { version, size, sha256: hash, ...(date && { date }), ...(notes && { notes }) }
const release = m ? fields : verifyWindowsRelease(signWindowsRelease(fields, releaseKey), readFileSync(publicFile, 'utf8'))
const data = JSON.stringify(release) + '\n'
execFileSync('/bin/bash', [fileURLToPath(new URL('./sync-site.sh', import.meta.url)), platform, version, binary, hash], { input: data })
if (read('https://www.shinghan.com/canvas/' + platform + '-release.json').toString() !== data)
  throw Error('Published website release mismatch. Retry sync.')
writeFileSync(file, data)
console.log('Website download updated', platform, version)
