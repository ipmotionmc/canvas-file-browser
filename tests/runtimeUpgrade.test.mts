import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { RuntimeStatus } from '../src/core/runtime.ts'
import { builtin, currentManifest, parseManifest, platformKey, resetManifest, useManifest, verifyManifest, type RuntimeManifest } from '../src/main/runtime/catalog.ts'
import { configureRuntime, installedExecutable, installedVersions, Runtime, runtimePreferred } from '../src/main/runtime/service.ts'
import { releasePublicKey } from '../src/main/updates/releaseKey.ts'

const keys = generateKeyPairSync('ed25519')
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const signed = (m: RuntimeManifest, key = keys.privateKey) => ({ ...m, signature: sign(null, Buffer.from(JSON.stringify(m)), key).toString('base64') })

function tar(entries: { name: string; data: string; mode?: number }[]) {
  const blocks: Buffer[] = []
  for (const { name, data, mode = 0o644 } of entries) {
    const body = Buffer.from(data), header = Buffer.alloc(512)
    header.write(name, 0, 100); header.write(mode.toString(8).padStart(7, '0') + '\0', 100)
    header.write('0000000\0', 108); header.write('0000000\0', 116)
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124); header.write('00000000000\0', 136)
    header.write('        ', 148); header.write('0', 156); header.write('ustar\0' + '00', 257)
    let sum = 0
    for (const byte of header) sum += byte
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    blocks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

async function scratch(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-upgrade-')))
  t.after(async () => { resetManifest(); await fs.rm(dir, { recursive: true, force: true }) })
  return dir
}

test('the app ships a valid manifest, and the public key it checks with is the release key', async () => {
  assert.equal(parseManifest(builtin), builtin)
  assert.equal(releasePublicKey, await fs.readFile(new URL('../scripts/release/update-public.pem', import.meta.url), 'utf8'))
})

test('a manifest is refused when anything in it could reach outside its folders or run something unexpected', () => {
  const codex = builtin.tools.codex
  const pkg = Object.values(codex.packages)[0]!
  const withPkg = (patch: object) => ({ ...builtin, tools: { ...builtin.tools, codex: { ...codex, packages: { 'darwin-arm64': { ...pkg, ...patch } } } } })
  for (const bad of [
    { ...builtin, kind: 'other' }, { ...builtin, serial: 0 }, { ...builtin, serial: 1.5 },
    { ...builtin, tools: { codex } },
    { ...builtin, tools: { ...builtin.tools, codex: { ...codex, version: '../1' } } },
    { ...builtin, tools: { ...builtin.tools, codex: { ...codex, packages: { 'beos-x86': pkg } } } },
    withPkg({ file: 'codex/0.180.0/../../evil.tgz' }), withPkg({ file: 'ffmpeg/0.180.0/x.tgz' }), withPkg({ file: '/etc/passwd' }),
    withPkg({ size: 0 }), withPkg({ size: 2 ** 31 }), withPkg({ sha256: 'abc' }),
    withPkg({ root: '../' }), withPkg({ root: 'package/vendor' }),
    withPkg({ entry: '../bin/codex' }), withPkg({ entry: 'codex' }),
    withPkg({ check: ['--version; rm -rf ~'] }), withPkg({ check: ['a', 'b', 'c', 'd', 'e'] }),
  ]) assert.throws(() => parseManifest(bad), /Invalid runtime manifest/, JSON.stringify(bad).slice(0, 80))
})

test('only a manifest signed with the release key counts, and only one with a higher serial replaces the current one', () => {
  const next: RuntimeManifest = { ...builtin, serial: builtin.serial + 1 }
  assert.deepEqual(verifyManifest(signed(next), publicKey), next)
  assert.throws(() => verifyManifest({ ...signed(next), serial: 99 }, publicKey), /signature/, 'tampered')
  assert.throws(() => verifyManifest(signed(next, generateKeyPairSync('ed25519').privateKey), publicKey), /signature/, 'another key')
  assert.throws(() => verifyManifest({ version: '0.1.6', signature: signed(next).signature }, publicKey))
  try {
    assert.equal(useManifest(next), true)
    assert.equal(currentManifest().serial, builtin.serial + 1)
    assert.equal(useManifest(builtin), false, 'never back to an older one')
    assert.equal(useManifest(next), false, 'nor the same one again')
  } finally { resetManifest() }
})

test('installed tools upgrade from the CDN in the background, keep working meanwhile, and the manifest outlives a restart', { skip: process.platform === 'win32' }, async t => {
  const dir = await scratch(t)
  const root = join(dir, 'runtime')
  // An older Codex this app installed earlier, still in use.
  const old = join(root, 'codex', '0.170.0')
  await fs.mkdir(join(old, 'bin'), { recursive: true })
  await fs.writeFile(join(old, 'bin', 'codex'), '#!/bin/sh\necho codex-cli 0.170.0\n', { mode: 0o755 })

  const archive = tar([{ name: 'package/vendor/t/bin/codex', data: '#!/bin/sh\necho codex-cli 0.200.0\n', mode: 0o755 }])
  const next: RuntimeManifest = {
    kind: 'bohu-runtime', serial: builtin.serial + 1,
    tools: {
      ...builtin.tools,
      codex: { version: '0.200.0', packages: { [platformKey()]: {
        file: 'codex/0.200.0/codex.tgz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'),
        root: 'package/vendor/t/', entry: 'bin/codex',
      } } },
    },
  }
  let manifest: object = signed(next)
  const requests: string[] = []
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname
    requests.push(path)
    if (path === '/manifest.json') return res.writeHead(200).end(JSON.stringify(manifest))
    if (path === '/codex/0.200.0/codex.tgz') return res.writeHead(200, { 'content-length': archive.length }).end(archive)
    res.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'

  configureRuntime(root, publicKey)
  const events: RuntimeStatus[] = []
  const runtime = new Runtime((_, status) => events.push(status as RuntimeStatus), { origin })
  // Before: the app's own manifest names a version not installed here, so the older one runs.
  assert.equal(installedExecutable('codex'), join(old, 'bin', 'codex'))
  assert.deepEqual([runtime.status('codex').installed, runtime.status('codex').version], ['0.170.0', builtin.tools.codex.version])
  assert.equal(runtimePreferred('codex'), false)

  // A manifest signed with another key is ignored, and nothing is downloaded for it.
  manifest = signed(next, generateKeyPairSync('ed25519').privateKey)
  await runtime.refresh(publicKey)
  assert.equal(currentManifest().serial, builtin.serial)
  assert.ok(!requests.includes('/codex/0.200.0/codex.tgz'))

  manifest = signed(next)
  await runtime.refresh(publicKey)
  const exe = installedExecutable('codex')!
  assert.equal(exe, join(root, 'codex', '0.200.0', 'bin', 'codex'))
  assert.deepEqual(installedVersions('codex').map(v => v.version), ['0.200.0'], 'the old version is removed once the new one works')
  assert.equal(runtimePreferred('codex'), false, 'an upgrade does not change whose copy is used')
  assert.ok(events.some(e => e.tool === 'codex' && e.state === 'downloading'))
  assert.equal(runtime.status('codex').state, 'installed')
  assert.ok(!requests.some(p => p.startsWith('/ffmpeg/')), 'a tool never installed is left alone')
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(join(root, 'manifest.json'), 'utf8'))).sort(), ['kind', 'serial', 'signature', 'tools'])

  // After a restart the cached manifest is used, even with the CDN unreachable.
  resetManifest()
  configureRuntime(root, publicKey)
  assert.equal(currentManifest().serial, builtin.serial + 1)
  assert.equal(installedExecutable('codex'), exe)

  // A later refresh with nothing new downloads nothing.
  const before = requests.length
  await runtime.refresh(publicKey)
  assert.deepEqual(requests.slice(before), ['/manifest.json'])
})

test('installing by hand takes the latest published version, not the one the app shipped with', { skip: process.platform === 'win32' }, async t => {
  const dir = await scratch(t)
  const archive = tar([{ name: 'package/vendor/t/bin/codex', data: '#!/bin/sh\necho codex-cli 0.300.0\n', mode: 0o755 }])
  const next: RuntimeManifest = {
    kind: 'bohu-runtime', serial: builtin.serial + 5,
    tools: { ...builtin.tools, codex: { version: '0.300.0', packages: { [platformKey()]: {
      file: 'codex/0.300.0/codex.tgz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'),
      root: 'package/vendor/t/', entry: 'bin/codex',
    } } } },
  }
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname
    if (path === '/manifest.json') return res.writeHead(200).end(JSON.stringify(signed(next, keys.privateKey)))
    if (path === '/codex/0.300.0/codex.tgz') return res.writeHead(200, { 'content-length': archive.length }).end(archive)
    res.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  configureRuntime(join(dir, 'runtime'), publicKey)
  const runtime = new Runtime(() => {}, { origin: 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/', publicKey })
  const done = await runtime.install('codex')
  assert.equal(done.state, 'installed', done.error)
  assert.equal(done.version, '0.300.0')
  assert.equal(installedExecutable('codex'), join(dir, 'runtime', 'codex', '0.300.0', 'bin', 'codex'))
})
