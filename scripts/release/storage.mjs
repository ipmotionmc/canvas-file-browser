// The storage says what was uploaded: its etag is a hash of the content. The public CDN is only looked at,
// because the machines that publish are abroad and cannot always reach it.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const bucket = 'oss-xinghan'
const qshell = (args, options) => spawnSync('qshell', args, { encoding: 'utf8', timeout: 60000, ...options })

/** The etag of a stored file, or null when there is none. */
export function stat(key) {
  const result = qshell(['stat', bucket, key]), info = result.stdout + result.stderr
  if (/no such file/i.test(info) && !result.error) return null
  const tag = info.match(/^Etag:\s+(\S+)/m)?.[1]
  if (result.status !== 0 || !tag) throw Error('Storage stat failed for ' + key)
  return tag
}
export function etag(file) {
  const result = qshell(['qetag', file]), tag = result.stdout?.trim()
  if (result.status !== 0 || !tag) throw Error('Cannot hash ' + file)
  return tag
}
/** Reads a small file from the storage itself, or else from its public address, and checks that it is the stored one. */
export function readStored(key, url) {
  const dir = mkdtempSync(join(tmpdir(), 'bohu-release-')), file = join(dir, 'file'), tag = stat(key)
  const ways = [() => qshell(['get', bucket, key, '-o', file]), () => spawnSync('curl', ['-fsS', '--connect-timeout', '15', '--max-time', '60', '--retry', '2', '-o', file, url + '?t=' + Date.now()])]
  try {
    for (const get of ways) if (get().status === 0 && existsSync(file) && etag(file) === tag) return readFileSync(file)
    throw Error('Cannot read ' + key + ' from the storage')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
/** Uploads a file unless it is there already, and has the storage confirm its content. */
export function store(key, file, type, { overwrite = false, timeout = 600000 } = {}) {
  const tag = etag(file), old = stat(key)
  if (old && old !== tag && !overwrite) throw Error('Remote file conflict for ' + key)
  if (old !== tag) {
    console.log('Uploading', key)
    const put = qshell(['fput', '-t', type, ...(overwrite ? ['--overwrite'] : []), bucket, key, file], { timeout, stdio: 'ignore' })
    if (put.status !== 0) throw Error('Upload failed for ' + key)
    if (stat(key) !== tag) throw Error('Storage etag mismatch for ' + key)
  }
  console.log('Stored', key)
}
export function purge(urls) {
  if (qshell(['cdnrefresh'], { input: urls.join('\n') + '\n' }).status !== 0) warn('CDN purge failed for ' + urls.join(', '))
}
function warn(text) { console.warn((process.env.GITHUB_ACTIONS ? '::warning::' : '') + text) }

// What curl returns when it never got an answer, as opposed to a wrong one.
const unreachable = [5, 6, 7, 16, 18, 28, 35, 52, 55, 56, 92]
/** Looks at the public copy. A wrong one is an error; not getting through is only reported.
 * A replaced file can be served from the CDN's old copy for a while, so it may be asked for again. */
export function look(url, right, { tries = 1, seconds = 60, bytes = 1 << 20, pause = 10, run = spawnSync } = {}) {
  for (let left = tries; ;) {
    const got = run('curl', ['-fsS', '--connect-timeout', '15', '--max-time', String(seconds), '--retry', '1', url], { maxBuffer: bytes + 1024 })
    if (got.status === 0 && right(got.stdout)) return true
    if (unreachable.includes(got.status)) { warn('Not checked, no connection from here: ' + url); return false }
    if (!--left) throw Error('The public copy is wrong or missing: ' + url)
    spawnSync('sleep', [String(pause)])
  }
}
