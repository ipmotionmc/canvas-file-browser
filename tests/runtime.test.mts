import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { RuntimeStatus } from '../src/core/runtime.ts'
import { extractTgz, insideRoot } from '../src/main/runtime/tar.ts'
import { configureRuntime, installedExecutable, installedProgram, Runtime, runtimePreferred, runtimeRoot } from '../src/main/runtime/service.ts'
import { binary, systemBinary } from '../src/main/media/ffmpeg.ts'
import { withRuntimeTools } from '../src/main/agents/discovery.ts'
import { builtin, packageFor, parseManifest, resetManifest, type RuntimeManifest, type RuntimePackage } from '../src/main/runtime/catalog.ts'
const catalog = builtin.tools

/** A minimal ustar writer, so tests can build archives a normal tool would refuse to make. */
function tar(entries: { name: string; data?: string; type?: string; mode?: number; link?: string }[]) {
  const blocks: Buffer[] = []
  for (const { name, data = '', type = '0', mode = 0o644, link = '' } of entries) {
    const body = Buffer.from(data)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100)
    header.write(mode.toString(8).padStart(7, '0') + '\0', 100)
    header.write('0000000\0', 108); header.write('0000000\0', 116)
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124)
    header.write('00000000000\0', 136)
    header.write('        ', 148)
    header.write(type, 156)
    header.write(link, 157, 100)
    header.write('ustar\0' + '00', 257)
    let sum = 0
    for (const byte of header) sum += byte
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    blocks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

async function scratch(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-runtime-')))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
async function unpack(dir: string, archive: Buffer, root = 'package/vendor/t/') {
  const file = join(dir, 'a.tgz'), dest = join(dir, 'out')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(file, archive)
  await fs.mkdir(dest, { recursive: true })
  return { dest, files: await extractTgz(createReadStream(file), dest, root, path => path.startsWith('bin/')) }
}

test('only plain paths under the package folder are kept', () => {
  const root = 'package/vendor/t/'
  assert.equal(insideRoot('package/vendor/t/bin/codex', root), 'bin/codex')
  assert.equal(insideRoot('package/vendor/t/codex-path/', root), 'codex-path')
  for (const name of ['package/README.md', 'package/vendor/t/', 'package/vendor/t/../x', 'package/vendor/t//etc', 'package/vendor/t/a/./b', 'package/vendor/t/a\\b', 'package/vendor/other/x'])
    assert.equal(insideRoot(name, root), undefined, name)
})

test('a package unpacks its files under the folder, with programs runnable and the rest left out', async t => {
  const dir = await scratch(t)
  const { dest, files } = await unpack(dir, tar([
    { name: 'package/README.md', data: 'readme' },
    { name: 'package/vendor/t/', type: '5', mode: 0o755 },
    { name: 'package/vendor/t/bin/tool', data: '#!/bin/sh\necho ok\n', mode: 0o755 },
    { name: 'package/vendor/t/codex-path/rg', data: 'rg' },
    { name: 'package/vendor/t/' + 'deep/'.repeat(4) + 'notes.txt', data: 'x'.repeat(1300) },
  ]))
  assert.deepEqual(files.sort(), ['bin/tool', 'codex-path/rg', 'deep/deep/deep/deep/notes.txt'])
  assert.equal(await fs.readFile(join(dest, 'deep/deep/deep/deep/notes.txt'), 'utf8'), 'x'.repeat(1300))
  await assert.rejects(fs.access(join(dest, 'README.md')))
  if (process.platform !== 'win32') {
    assert.equal(statSync(join(dest, 'bin/tool')).mode & 0o111, 0o111)
    assert.equal(execFileSync(join(dest, 'bin/tool'), { encoding: 'utf8' }), 'ok\n')
  }
})

test('long names written by a real tar in pax format unpack too', { skip: process.platform === 'win32' }, async t => {
  const dir = await scratch(t)
  const long = 'package/vendor/t/' + 'a-rather-long-folder-name/'.repeat(5) + 'file.txt'
  await fs.mkdir(join(dir, 'src', long, '..'), { recursive: true })
  await fs.writeFile(join(dir, 'src', long), 'long')
  const archive = join(dir, 'pax.tgz')
  execFileSync('tar', ['--format', 'pax', '-czf', archive, '-C', join(dir, 'src'), 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  const { dest, files } = await unpack(dir, await fs.readFile(archive))
  assert.deepEqual(files, [long.slice('package/vendor/t/'.length)])
  assert.equal(await fs.readFile(join(dest, files[0]), 'utf8'), 'long')
})

test('links, escapes and damaged archives are refused', async t => {
  const dir = await scratch(t)
  await assert.rejects(unpack(join(dir, '1'), tar([{ name: 'package/vendor/t/bin/codex', type: '2', link: '/etc/passwd' }])), /Unsupported/)
  // A path that climbs out is not unpacked anywhere.
  const climbed = await unpack(join(dir, '2'), tar([{ name: 'package/vendor/t/../../../../escape', data: 'x' }]))
  assert.deepEqual(climbed.files, [])
  await assert.rejects(fs.access(join(dir, 'escape')))
  const whole = tar([{ name: 'package/vendor/t/bin/tool', data: 'x'.repeat(2000) }])
  await assert.rejects(unpack(join(dir, '3'), whole.subarray(0, whole.length - 40)))
  const damaged = Buffer.from(gzipSync(Buffer.concat([Buffer.alloc(512, 7), Buffer.alloc(1024)])))
  await assert.rejects(unpack(join(dir, "4"), damaged), /Damaged|Invalid/)
})

test('the tools folder is beside the data on macOS and under Local AppData on Windows', () => {
  assert.equal(runtimeRoot('/Users/a/Library/Application Support/唐伯虎', {}, 'darwin'), '/Users/a/Library/Application Support/唐伯虎/runtime')
  assert.equal(runtimeRoot('C:\\data', { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'win32'), join('C:\\Users\\a\\AppData\\Local', 'Bohu', 'runtime'))
  assert.equal(packageFor('codex', 'darwin-arm64')?.entry, 'bin/codex')
  assert.equal(packageFor('codex', 'win32-x64')?.entry, 'bin/codex.exe')
  assert.equal(packageFor('codex', 'linux-x64'), undefined)
  for (const tool of ['codex', 'ffmpeg'] as const) for (const [key, pkg] of Object.entries(catalog[tool].packages)) {
    assert.match(pkg!.sha256, /^[a-f0-9]{64}$/)
    assert.ok(pkg!.file.startsWith(tool + '/' + catalog[tool].version + '/') && pkg!.size > 1e7, tool + ' ' + key)
    assert.ok(pkg!.entry.startsWith('bin/') && pkg!.entry.endsWith(key.startsWith('win32') ? '.exe' : tool))
  }
  assert.deepEqual(packageFor('ffmpeg', 'darwin-arm64')?.check, ['-hide_banner', '-version'])
})

test('Codex installs from the CDN with progress, only when it matches, and can be removed', async t => {
  const dir = await scratch(t)
  const archive = tar([{ name: 'package/vendor/t/bin/codex', data: '#!/bin/sh\necho codex-cli 0.180.0\n', mode: 0o755 },
    { name: 'package/vendor/t/codex-path/rg', data: 'rg' }])
  const archives = new Map<string, Buffer>()
  const server = createServer((req, res) => {
    const served = archives.get(req.url!.slice(1))
    if (req.url === '/codex/good.tgz') { res.writeHead(200, { 'content-length': archive.length }); res.end(archive) }
    else if (served) { res.writeHead(200, { 'content-length': served.length }); res.end(served) }
    else if (req.url === '/codex/bad.tgz') { res.end(Buffer.alloc(archive.length, 1)) }
    else { res.writeHead(404); res.end() }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
  const good: RuntimePackage = { file: 'codex/good.tgz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'), root: 'package/vendor/t/', entry: 'bin/codex' }
  let pkg = good
  const events: RuntimeStatus[] = []
  const runtime = new Runtime((_, status) => events.push(status as RuntimeStatus), { origin, pkg: () => pkg })
  configureRuntime(join(dir, 'runtime'))

  assert.equal(runtime.status('codex').state, 'absent')
  const done = await runtime.install('codex')
  assert.equal(done.state, 'installed')
  assert.deepEqual([...new Set(events.map(e => e.state))], ['downloading', 'unpacking', 'installed'])
  assert.equal(events.filter(e => e.state === 'downloading').at(-1)?.progress, 100)
  const exe = installedExecutable('codex', good)!
  assert.equal(exe, join(dir, 'runtime', 'codex', catalog.codex.version, 'bin', 'codex'))
  if (process.platform !== 'win32') assert.equal(execFileSync(exe, { encoding: 'utf8' }), 'codex-cli 0.180.0\n')
  assert.deepEqual(await fs.readdir(join(dir, 'runtime', 'codex')), [catalog.codex.version], 'no download or unpack folder is left behind')

  // Installing is choosing it. People with their own Codex can go back to it, and the choice is kept.
  assert.equal(done.preferred, true)
  assert.equal(runtimePreferred('codex'), true)
  assert.equal(runtime.use('codex', false).preferred, false)
  configureRuntime(join(dir, 'runtime'))
  assert.equal(runtimePreferred('codex'), false)
  runtime.use('codex', true)
  configureRuntime(join(dir, 'runtime'))
  assert.equal(runtimePreferred('codex'), true)
  assert.deepEqual(await fs.readdir(join(dir, 'runtime')), ['codex', 'settings.json'])

  await runtime.remove('codex')
  assert.equal(runtime.status('codex').state, 'absent')
  assert.equal(runtimePreferred('codex'), false, 'removing it goes back to their own')
  assert.throws(() => runtime.use('codex', true), /请先下载/)
  pkg = { ...good, file: 'codex/bad.tgz' }
  const failed = await runtime.install('codex')
  assert.equal(failed.state, 'failed')
  assert.match(failed.error ?? '', /校验/)
  assert.equal(installedExecutable('codex', pkg), undefined)
  assert.deepEqual(await fs.readdir(join(dir, 'runtime', 'codex')), [])
  const broken = tar([{ name: 'package/vendor/t/bin/codex', data: '#!/bin/sh\nexit 3\n', mode: 0o755 }])
  archives.set('codex/broken.tgz', broken)
  pkg = { ...good, file: 'codex/broken.tgz', size: broken.length, sha256: createHash('sha256').update(broken).digest('hex') }
  const unstartable = await runtime.install('codex')
  assert.equal(unstartable.state, 'failed')
  assert.match(unstartable.error ?? '', /无法启动/)
  assert.equal(installedExecutable('codex', pkg), undefined, 'a program that does not start is not kept')
  pkg = { ...good, file: 'codex/missing.tgz' }
  assert.match((await runtime.install('codex')).error ?? '', /404/)
})

test('a download cut off halfway continues where it stopped, or starts over when the server ignores the range', async t => {
  const dir = await scratch(t)
  const program = '#!/bin/sh\necho codex-cli 0.180.0\n#' + 'x'.repeat(300_000) + '\n'
  const archive = tar([{ name: 'package/vendor/t/bin/codex', data: program, mode: 0o755 }])
  const ranges: (string | undefined)[] = []
  let honour = true
  const server = createServer((req, res) => {
    // No manifest published: the install goes by the app's own.
    if (req.url!.startsWith('/manifest.json')) return void res.writeHead(404).end()
    ranges.push(req.headers.range)
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    if (!req.headers.range) {
      // First try: send half, then drop the connection.
      res.writeHead(200, { 'content-length': archive.length })
      res.write(archive.subarray(0, archive.length >> 1), () => res.destroy())
      return
    }
    if (!honour) { res.writeHead(200, { 'content-length': archive.length }); res.end(archive); return }
    res.writeHead(206, { 'content-range': 'bytes ' + from + '-' + (archive.length - 1) + '/' + archive.length, 'content-length': archive.length - from })
    res.end(archive.subarray(from))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
  const pkg: RuntimePackage = { file: 'codex/x.tgz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'), root: 'package/vendor/t/', entry: 'bin/codex' }
  for (const server of [true, false]) {
    honour = server
    ranges.length = 0
    configureRuntime(join(dir, String(server)))
    const runtime = new Runtime(() => {}, { origin, pkg: () => pkg })
    const done = await runtime.install('codex')
    assert.equal(done.state, 'installed', done.error)
    assert.equal(ranges[0], undefined)
    assert.match(ranges[1] ?? '', /^bytes=\d+-$/)
    assert.ok(Number(ranges[1]!.slice(6, -1)) > 0)
    assert.equal((await fs.readFile(installedExecutable('codex', pkg)!)).length, program.length)
  }
})

test('the installed FFmpeg is found by media and agents: first when chosen, otherwise after the person\'s own', { skip: process.platform === 'win32' }, async t => {
  const dir = await scratch(t)
  const archive = tar([
    { name: 'ffmpeg-9.1/bin/ffmpeg', data: '#!/bin/sh\necho "ffmpeg version 9.1"\n', mode: 0o755 },
    { name: 'ffmpeg-9.1/bin/ffprobe', data: '#!/bin/sh\necho "ffprobe version 9.1"\n', mode: 0o755 },
    { name: 'ffmpeg-9.1/LICENSE.txt', data: 'GNU GENERAL PUBLIC LICENSE' },
  ])
  const server = createServer((_, res) => { res.writeHead(200, { 'content-length': archive.length }); res.end(archive) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const pkg: RuntimePackage = { file: 'ffmpeg/x.tgz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'),
    root: 'ffmpeg-9.1/', entry: 'bin/ffmpeg', check: ['-hide_banner', '-version'] }
  configureRuntime(join(dir, 'runtime'))
  const own = systemBinary('ffmpeg')
  const runtime = new Runtime(() => {}, { origin: 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/', pkg: () => pkg, system: () => own })
  assert.equal(runtime.status('ffmpeg').system, own)
  const done = await runtime.install('ffmpeg')
  assert.equal(done.state, 'installed', done.error)
  const ffmpeg = installedExecutable('ffmpeg', pkg)!, ffprobe = installedProgram('ffmpeg', 'ffprobe', pkg)!
  assert.equal(await fs.readFile(join(dir, 'runtime/ffmpeg', catalog.ffmpeg.version, 'LICENSE.txt'), 'utf8'), 'GNU GENERAL PUBLIC LICENSE')
  assert.ok(ffprobe.endsWith('/bin/ffprobe'))

  // installedExecutable in binary() looks at the real catalog entry, whose entry path is the same.
  assert.equal(await binary('ffmpeg'), ffmpeg, 'chosen by installing it')
  assert.equal(await binary('ffprobe'), ffprobe)
  assert.deepEqual(withRuntimeTools(['/usr/bin', '/bin']), [join(ffmpeg, '..'), '/usr/bin', '/bin'])
  runtime.use('ffmpeg', false)
  assert.equal(await binary('ffmpeg'), own ?? ffmpeg, 'the person\'s own first, ours when they have none')
  assert.deepEqual(withRuntimeTools(['/usr/bin', '/bin']), ['/usr/bin', '/bin', join(ffmpeg, '..')])
  await runtime.remove('ffmpeg')
  if (own) assert.equal(await binary('ffmpeg'), own)
  else await assert.rejects(binary('ffmpeg'), /设置 → 视频工具/)
  assert.deepEqual(withRuntimeTools(['/usr/bin']), ['/usr/bin'])
})
