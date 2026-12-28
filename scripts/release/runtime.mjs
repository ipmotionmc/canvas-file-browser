// Uploads the runtime packages listed in src/main/runtime/catalog.ts to the CDN, unchanged.
//   gh release download rust-v<version> --repo openai/codex -p 'codex-npm-darwin-arm64-<version>.tgz' -p 'codex-npm-win32-x64-<version>.tgz' -D <dir>
//   npm run runtime:publish -- <dir> [codex|ffmpeg]
//   FFmpeg packages come from scripts/release/ffmpeg-package.mjs.
// Each file must match the size and digest pinned in the catalog (the digests GitHub publishes).
// Existing files are never replaced. Every upload is read back from the CDN and checked again.
import { createHash } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { catalog, runtimeOrigin } from '../../src/main/runtime/catalog.ts'

const bucket = 'oss-xinghan'
const prefix = new URL(runtimeOrigin).pathname.slice(1)
const dir = resolve(process.argv[2] ?? '.')
const only = process.argv[3]
if (only && !(only in catalog)) throw Error('Unknown tool ' + only)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function stat(key) {
  const result = spawnSync('qshell', ['stat', bucket, key], { encoding: 'utf8', timeout: 30000 })
  const info = result.stdout + result.stderr
  if (/no such file/i.test(info) && !result.error) return null
  if (result.status !== 0) throw Error('Storage stat failed for ' + key)
  return Number(info.match(/^Fsize:\s+(\d+)/m)?.[1])
}

for (const [tool, release] of Object.entries(catalog)) {
  if (only && tool !== only) continue
  for (const [platform, pkg] of Object.entries(release.packages)) {
    const key = prefix + pkg.file
    const local = join(dir, basename(pkg.file))
    const bytes = readFileSync(local)
    if (bytes.length !== pkg.size || sha256(bytes) !== pkg.sha256) throw Error(local + ' does not match the catalog')
    const remote = stat(key)
    if (remote === null) {
      console.log('Uploading', tool, platform, (pkg.size / 1e6).toFixed(0) + ' MB')
      const put = spawnSync('qshell', ['fput', '-t', 'application/gzip', bucket, key, local], { timeout: 1_800_000, stdio: 'inherit' })
      if (put.status !== 0) throw Error('Upload failed for ' + key)
    } else if (remote !== pkg.size) throw Error('A different file is already at ' + key)
    console.log('Verifying', runtimeOrigin + pkg.file)
    // Large reads from the CDN are sometimes cut off; continue where they stopped.
    const copy = join(tmpdir(), 'bohu-runtime-' + process.pid + '-' + basename(pkg.file))
    try {
      execFileSync('curl', ['-fsS', '--retry', '5', '--retry-all-errors', '-C', '-', '--max-time', '1800', '-o', copy, runtimeOrigin + pkg.file])
      const fetched = readFileSync(copy)
      if (fetched.length !== pkg.size || sha256(fetched) !== pkg.sha256) throw Error('CDN copy does not match for ' + key)
    } finally { rmSync(copy, { force: true }) }
  }
}
console.log('Runtime packages are on the CDN')
