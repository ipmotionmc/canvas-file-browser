import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The website server is a folder here: a stand-in for ssh runs the commands in it, and one for curl is its connection to the CDN. */
function server(t: { after(work: () => void): void }) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-site-'))), root = join(tmp, 'site'), bin = join(tmp, 'bin'), name = 'Bohu-mac-0.1.12-arm64.dmg', file = join(tmp, name), log = join(tmp, 'log')
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  for (const dir of [bin, join(root, 'current/download')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, 'current/download/index.html'), '')
  writeFileSync(file, 'the installer')
  const script = (id: string, text: string) => { writeFileSync(join(bin, id), '#!/bin/bash\n' + text); chmodSync(join(bin, id), 0o755) }
  script('ssh', `cmd="\${@: -1}"; n=$(cat <<<"$cmd" | grep -c 'cat > '); [ "$n" = 0 ] || echo sent >> ${log}\nexec bash -c "\${cmd//\\/srv\\/canvas-replay/${root}}"\n`)
  const sha256 = createHash('sha256').update('the installer').digest('hex')
  return {
    root, name, cdn: (text: string) => script('curl', `echo fetched >> ${log}\nwhile [ "$1" != -o ]; do shift; done\n${text}\n`),
    log: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    sync: () => spawnSync('/bin/bash', ['scripts/release/sync-site.sh', 'mac', '0.1.12', file, sha256, 'https://cdn.test/bohu/' + name], { encoding: 'utf8', input: JSON.stringify({ version: '0.1.12', size: 13, sha256 }) + '\n', env: { ...process.env, PATH: bin + ':' + process.env.PATH, DEPLOY_HOST: 'h', DEPLOY_PORT: '1', DEPLOY_USER: 'u', DEPLOY_SSH_KEY: 'k' } }),
    published: () => existsSync(join(root, 'current/mac-release.json')) && JSON.parse(readFileSync(join(root, 'current/mac-release.json'), 'utf8')).version,
    kept: () => readdirSync(join(root, 'packages')).map((f) => f + ':' + readFileSync(join(root, 'packages', f), 'utf8')),
  }
}

test('the website server fetches the installer from the CDN by itself, once', { skip: process.platform === 'win32' }, (t) => {
  const site = server(t)
  site.cdn('printf "the installer" > "$2"')
  for (let i = 0; i < 2; i++) { const run = site.sync(); assert.equal(run.status, 0, run.stderr) }
  assert.deepEqual(site.log(), ['fetched'])
  assert.deepEqual(site.kept(), [site.name + ':the installer'])
  assert.equal(readFileSync(join(site.root, 'current/files', site.name), 'utf8'), 'the installer')
  assert.equal(site.published(), '0.1.12')
})
test('the installer is sent when the server gets nothing, or something else, from the CDN', { skip: process.platform === 'win32' }, (t) => {
  for (const answer of ['exit 28', 'printf "an old one" > "$2"']) {
    const site = server(t)
    site.cdn(answer)
    const run = site.sync()
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stderr, /sending it/)
    assert.deepEqual(site.log(), ['fetched', 'sent'])
    assert.deepEqual(site.kept(), [site.name + ':the installer'], 'nothing half done is left')
    assert.equal(site.published(), '0.1.12')
  }
})
