import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { get as httpGet, request, type IncomingMessage } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { phoneChannels } from '../src/core/phone.ts'
import { heldBy, lintManifest, may, opensOf, pointsOf, requiredPermissions, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { phoneDevices } from '../src/main/phone/devices.ts'
import { phoneServer } from '../src/main/phone/server.ts'
import { serverTimes } from '../src/main/plugins/server.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import { localServer } from '../src/server/server.ts'

// The program is a script with a shebang line, which Windows cannot start.
const unix = { skip: process.platform === 'win32' }
const ledger = join(import.meta.dirname, 'fixtures/ledger'), manifest = JSON.parse(await fs.readFile(join(ledger, 'plugin.json'), 'utf8'))
const until = async <T,>(find: () => T | Promise<T>, what = 'nothing came', ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const value = await find(); if (value) return value } throw Error(what) }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

interface Setup { change?: Record<string, unknown>; mode?: string; times?: Partial<typeof serverTimes>; uses?: () => boolean; builtin?: boolean }
async function setup(t: TestContext, { change = {}, mode, times = {}, uses, builtin }: Setup = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-server-'))), userData = join(dir, 'data'), place = join(dir, builtin ? 'servers' : 'data/plugins', 'ledger')
  const make = async (name: string, mark: object | null = { version: 1, plugin: 'ledger', kind: 'book', file: name + '.ledger' }) => { const at = join(dir, name); await fs.mkdir(join(at, '.bohu'), { recursive: true }); if (mark) await fs.writeFile(join(at, '.bohu/project.json'), JSON.stringify(mark)); return at }
  const a = await make('甲 项目'), b = await make('乙'), sent: unknown[][] = []
  let root: string | null = a
  await fs.cp(ledger, place, { recursive: true })
  await fs.writeFile(join(place, 'plugin.json'), JSON.stringify({ ...manifest, ...change }))
  if (mode) await fs.writeFile(join(place, 'bin/mode'), mode)
  if (builtin) await fs.chmod(join(place, 'bin/server.mjs'), 0o755)
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), closed: (() => void)[] = [], events: unknown[][] = []
  const me: Caller = { id: '1', send: (...args) => { events.push(args) }, onClose: (listener) => { closed.push(listener) } }
  const service = new PluginService({ userData, servers: join(dir, 'servers'), pages: (token) => 'cfb://plugin-' + token + '/', root: () => root, broadcast: (...args) => { sent.push(args) }, usesProject: uses && ((id) => id === 'ledger' && uses()) })
  const servers = (service as any).servers
  servers.times = { ...serverTimes, retry: [30, 60, 90], begin: 30, ...times }
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args)), key = builtin ? 'builtin:ledger' : 'user:ledger'
  const find = async (): Promise<PluginInfo> => (await call('plugins:list')).find((p: PluginInfo) => p.key === key)
  const agree = async () => { const p = await find(); return call('plugins:enable', key, true, p.permissions, { opens: p.opens }) }
  const open = (): Promise<PluginPage> => call('plugins:openProject')
  /** Where a page of the client finds the program, read from the library it is served. */
  const library = async (page: PluginPage) => { const text = await (await service.serve(new Request('cfb://plugin-' + page.token + '/ui/bohu.js'), page.token + '/ui/ui/bohu.js')).text(); return JSON.parse(/const program = (".*?")/.exec(text)![1]) as string }
  const policy = async (page: PluginPage) => (await service.serve(new Request('cfb://plugin-' + page.token + '/ui/' + page.page), page.token + '/ui/' + page.page)).headers.get('Content-Security-Policy')!
  const status = async () => (await call('plugins:status'))[key]
  const log = async () => (await call('plugins:activity', key)).map((l: any) => l.kind + ' ' + l.text) as string[]
  const go = async (path: string) => { root = path; await service.openRoot(path) }
  return { dir, a, b, make, userData, place, service, servers, handlers, call, key, find, agree, open, library, policy, status, log, go, sent, closed, me, events, data: join(userData, 'plugin-data', builtin ? 'ledger' : 'user.ledger', 'server') }
}
const who = async (address: string, init?: RequestInit) => (await fetch(address + 'who', init)).json()
const socket = async (address: string, first = 1) => {
  const ws = new WebSocket(address.replace(/^http/, 'ws') + 'live'), heard: string[] = []
  let over = false
  ws.onmessage = ({ data }) => { heard.push(data) }
  ws.onclose = () => { over = true }
  if (first) await until(() => heard.length >= first || over, 'socket')
  return { ws, heard, over: () => over }
}

test('projects and a program are declared, agreed to and switched off like everything else', () => {
  const has = (path: string) => path !== 'missing', ok = (more: object) => lintManifest({ ...manifest, ...more }, has)
  assert.deepEqual(ok({}).problems, [])
  const kept = { ...manifest, server: { ...manifest.server, keep: true } }, { manifest: m } = lintManifest(kept, has)
  assert.deepEqual([requiredPermissions(m!), pointsOf(m), opensOf(m!)], [['process', 'background'], ['files', 'process', 'background'], ['*.ledger']])
  // Without main there is no backend that anything would rest on. A program that may not run does not stay either.
  assert.ok(may({ manifest: m, denied: [] }, 'process'))
  assert.equal(heldBy({ manifest: m, denied: ['process'] }, 'background'), 'process')
  const both = { ...m!, main: 'main.mjs' }
  assert.deepEqual([may({ manifest: both, denied: ['backend'] }, 'process'), may({ manifest: both, denied: ['backend'] }, 'background')], [true, true])
  for (const [more, problem] of [
    [{ projects: [manifest.projects[0], manifest.projects[0]] }, /projects：编号重复/], [{ projects: [{ ...manifest.projects[0], files: ['账.txt'] }] }, /create 需要形如/],
    [{ projects: [{ ...manifest.projects[0], entry: '../x.html' }] }, /projects\.0\.entry/], [{ server: { run: {} } }, /server\.run：至少填写/],
    [{ server: { run: { 'darwin-arm64': 'missing' } } }, /server\.run：找不到 missing/], [{ server: { run: { 'darwin-arm64': '/bin/sh' } } }, /相对路径/],
  ] as [object, RegExp][]) assert.match(ok(more).problems.join(), problem)
  const later = ok({ server: { run: { ...manifest.server.run, 'haiku-riscv64': 'bin/x' }, quick: true } })
  assert.deepEqual([later.problems, later.warnings.length], [[], 2], 'fields of a later version do no harm')
  assert.deepEqual(ok({ server: { run: { ...manifest.server.run, 'win32-x64': 'missing' } } }).problems, [], 'a package may leave out a system')
  assert.ok(phoneChannels.has('plugins:projectKinds') && phoneChannels.has('plugins:openProject'))
})

test('a project opens in the page of its plugin, and the program learns which one from the host alone', unix, async t => {
  const { a, b, service, agree, find, call, open, library, policy, status, log, go, data, key, make } = await setup(t)
  assert.deepEqual([(await find()).state, (await find()).permissions, (await find()).opens, await call('plugins:projectKinds')], ['off', ['process'], ['*.ledger'], []])
  await assert.rejects(open(), /没有启用/)
  await agree()
  assert.deepEqual(await call('plugins:projectKinds'), [{ key, plugin: 'ledger', kind: 'book', title: '账本', create: '新建账本', files: ['*.ledger'], suffix: '.ledger' }])
  assert.equal((await status()).backend, 'off', 'nothing runs before it is needed')
  const page = await open()
  assert.deepEqual([page.project, page.name, page.folder, page.page, page.path], [true, '甲 项目', true, 'ui/index.html', undefined])
  const at = await library(page), rules = await policy(page)
  assert.match(at, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/${page.token}/server/$`))
  for (const [name, wanted] of Object.entries({ 'connect-src': [at, at.replace('http', 'ws')], 'img-src': [at], 'media-src': [at], 'font-src': [at] })) for (const one of wanted) assert.ok(new RegExp(name + ' [^;]*').exec(rules)![0].split(' ').includes(one), name)
  assert.doesNotMatch(rules, /script-src[^;]*127\.0\.0\.1|https:/)
  const seen = await who(at, { headers: { Origin: 'null', 'X-Bohu-Project': 'elsewhere', 'X-Bohu-Token': 'x', 'x-bohu-anything': 'x', Authorization: 'Bearer x', Cookie: 'a=b', Referer: at, 'X-Mine': 'kept' } })
  assert.deepEqual([seen.project, seen.file, seen.device, seen.url, seen.locale], [a, join(a, '甲 项目.ledger'), 'computer', '/who', 'zh-CN'])
  assert.deepEqual(['cookie', 'authorization', 'origin', 'referer', 'x-bohu-anything', 'x-mine'].map((n) => seen.headers[n]), [undefined, undefined, undefined, undefined, undefined, 'kept'])
  assert.match(seen.headers['x-bohu-token'], /^[a-f0-9]{64}$/)
  // Its environment names its folders and nothing it could use against anybody.
  const names = /^(PATH|LANG|LC_ALL|TZ|TMPDIR|TEMP|TMP|HOME|__CF_USER_TEXT_ENCODING|BOHU_(SERVER|DATA|TOKEN|LOCALE))$/
  assert.deepEqual(seen.env.filter((n: string) => !names.test(n)), [])
  assert.deepEqual([(await status()).backend, (await status()).pages], ['running', 1])
  assert.ok((await log()).includes('log opening the books') && (await log()).includes('start 本机程序已启动') && !(await log()).some((l) => l.includes('BOHU_READY')))
  // Files are those of the project, without what is hidden in it.
  await call('plugins:call', page.token, 'files.write', ['账/一月.txt', '收入'])
  assert.equal(await fs.readFile(join(a, '账/一月.txt'), 'utf8'), '收入')
  assert.deepEqual((await call('plugins:call', page.token, 'files.list', [])).map((f: any) => f.name), ['账'])
  await assert.rejects(call('plugins:call', page.token, 'files.read', ['.bohu/project.json']), /路径无效/)
  await assert.rejects(call('plugins:call', page.token, 'files.read', ['../乙/x']), /路径无效/)
  // Another project: the page of the old one is over, and the same process serves the new one.
  await go(b)
  assert.ok(!service.isOpen(page.token))
  assert.equal((await fetch(at + 'who')).status, 404)
  const next = await open(), there = await who(await library(next), { headers: { 'X-Bohu-Project': encodeURIComponent(a), 'X-Bohu-File': encodeURIComponent(join(a, 'x')) } })
  assert.deepEqual([there.project, there.file, there.pid], [b, join(b, '乙.ledger'), seen.pid])
  // No way to name another page either, and the address answers to its own name only.
  const other = (await library(next)).replace(next.token, page.token)
  assert.equal((await fetch(other + 'who')).status, 404)
  const raw = (path: string, headers = {}) => new Promise<number>((done, fail) => { const to = new URL(at); request({ host: to.hostname, port: to.port, path, headers }, (res) => { res.resume(); done(res.statusCode!) }).on('error', fail).end() })
  assert.equal(await raw(`/${next.token}/server/who`), 200)
  assert.equal(await raw(`/${next.token}/server/who`, { Host: 'evil.test' }), 404)
  assert.equal(await raw(`/${next.token}/server/who`, { Origin: 'https://evil.test' }), 403)
  assert.equal(await raw(`/${next.token}/file/x`), 404)
  // An ordinary folder, one of a plugin that is not here, and one of a kind this version does not have.
  for (const [name, mark, why] of [['folder', null, /不是由插件/], ['foreign', { version: 1, plugin: 'other-one', kind: 'x1', file: 'x' }, /先安装/], ['newer', { version: 1, plugin: 'ledger', kind: 'tax', file: 'x' }, /更新插件/]] as const) { await go(await make(name, mark)); await assert.rejects(open(), why) }
  // Closed in an orderly way, it had time to put things away.
  await service.dispose()
  assert.equal(await fs.readFile(join(data, 'saved'), 'utf8'), String(seen.pid))
  assert.ok(!alive(seen.pid))
})

test('requests stream both ways: large files, ranges, events and sockets, for a page without an origin', unix, async t => {
  const { agree, open, library } = await setup(t)
  await agree()
  const at = await library(await open())
  await who(at)
  const counts = async () => (await fetch(at + 'counts')).json()
  // An upload arrives while it is still being sent, and pauses where the page pauses.
  const size = 96 * 1024 * 1024, part = randomBytes(1024 * 1024), hash = createHash('sha256')
  let half: () => void, go = new Promise<void>((done) => { half = done }), n = 0
  const body = new ReadableStream<Uint8Array>({ async pull(to) { if (n === size / 2) await go; hash.update(part); to.enqueue(part); n += part.length; if (n === size) to.close() } })
  const upload = fetch(at + 'upload', { method: 'PUT', body, duplex: 'half', headers: { Origin: 'null' } } as RequestInit)
  await until(async () => (await counts()).received === size / 2, 'the first half does not wait for the second')
  half!()
  assert.deepEqual(await (await upload).json(), { size, hash: hash.digest('hex') })
  // A download that nobody reads stops at the program, and what is read comes whole.
  const slow = await new Promise<IncomingMessage>((done) => httpGet(at + 'big?size=' + 512 * 1024 * 1024, done))
  slow.pause()
  let before = -1
  await until(async () => { const { sent } = await counts(), same = sent === before && sent > 0; before = sent; await wait(100); return same }, 'it goes on sending')
  assert.ok(before < 64 * 1024 * 1024, 'kept in between: ' + before)
  slow.destroy()
  const big = await fetch(at + 'big?size=' + 80 * 1024 * 1024, { headers: { Origin: 'null' } })
  let got = 0
  for await (const chunk of big.body as any) got += chunk.length
  assert.equal(got, 80 * 1024 * 1024)
  assert.deepEqual(['access-control-allow-origin', 'set-cookie', 'cross-origin-resource-policy', 'content-security-policy', 'x-total'].map((h) => big.headers.get(h)), ['null', null, 'cross-origin', "default-src 'none'; sandbox", 'all of it'])
  assert.match(big.headers.get('access-control-expose-headers')!, /x-total/)
  const range = await fetch(at + 'range', { headers: { Range: 'bytes=2-5' } })
  assert.deepEqual([range.status, range.headers.get('content-range'), await range.text()], [206, 'bytes 2-5/10', '2345'])
  // The browser asks first. The program is not bothered with it.
  const asked = await fetch(at + 'nothing', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'content-type,range' } })
  assert.deepEqual([asked.status, asked.headers.get('access-control-allow-origin'), asked.headers.get('access-control-allow-methods'), asked.headers.get('access-control-allow-headers')], [204, 'null', 'PATCH', 'content-type,range'])
  assert.deepEqual([(await who(at, { method: 'DELETE' })).method, (await (await fetch(at + 'moved')).json()).url], ['DELETE', '/who'])
  // Events come one by one, and leaving is noticed.
  const events = await fetch(at + 'events'), reader = events.body!.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: 1\n\n')
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: 2\n\n')
  await reader.cancel()
  await until(async () => (await counts()).open === 0, 'the stream was not closed')
  const { ws, heard } = await socket(at)
  assert.match(heard[0], /^project .*甲 项目$/)
  const long = '长'.repeat(9000)
  ws.send('hello'); ws.send(long)
  await until(() => heard.length === 3)
  assert.deepEqual(heard.slice(1), ['echo hello', 'echo ' + long])
  ws.close()
  await until(async () => (await counts()).open === 0, 'the socket was not closed')
})

test('what a page has open ends with the page, and with the permission behind it', unix, async t => {
  const { agree, open, library, policy, call, key, status, closed, service, find } = await setup(t)
  await agree()
  const first = await open(), at = await library(first), { pid } = await who(at), one = await socket(at), stream = (await fetch(at + 'events')).body!.getReader()
  await stream.read()
  await call('plugins:close', first.token)
  await until(one.over, 'the socket outlived its page')
  await assert.rejects(async () => { for (;;) if ((await stream.read()).done) throw Error('ended') })
  // Another page is not touched by that.
  const page = await open(), here = await library(page), two = await socket(here)
  assert.equal((await who(here)).pid, pid)
  await call('plugins:permit', key, 'process', false)
  await until(two.over, 'the socket outlived the permission')
  assert.ok(!service.isOpen(page.token))
  await until(() => !alive(pid), 'the program outlived the permission')
  assert.equal(await status(), undefined)
  // The project still opens, only without the program.
  const bare = await open()
  assert.equal(await library(bare), '')
  assert.doesNotMatch(await policy(bare), /127\.0\.0\.1/)
  assert.equal((await fetch(at.replace(first.token, bare.token) + 'who')).status, 404)
  await call('plugins:permit', key, 'process', true)
  const again = await open(), three = await socket(await library(again))
  // Without the files there is nothing to open.
  await call('plugins:permit', key, 'files', false)
  await until(three.over)
  assert.deepEqual(await call('plugins:projectKinds'), [])
  await assert.rejects(open(), /「打开项目里的文件」已关闭/)
  await call('plugins:permit', key, 'files', true)
  // The window goes, and its pages with it.
  const last = await socket(await library(await open()))
  for (const listener of closed) listener()
  await until(last.over)
  assert.equal((await find()).state, 'on')
})

test('one that is not ready in time or does not start is tried again, and says what happened', unix, async t => {
  const mute = await setup(t, { mode: 'mute', times: { ready: 300, retry: [] } })
  await mute.agree()
  const late = await fetch(await mute.library(await mute.open()) + 'who', { headers: { Origin: 'null' } })
  assert.equal(late.status, 503)
  assert.equal(late.headers.get('access-control-allow-origin'), 'null', 'the page can read why')
  assert.match((await late.json()).error, /没有启动：0 秒内没有报告就绪/)
  assert.deepEqual([(await mute.status()).backend, /BOHU_READY/.test((await mute.status()).error)], ['failed', true])

  const broken = await setup(t, { mode: 'broken', times: { retry: [20, 40] } })
  await broken.agree()
  const at = await broken.library(await broken.open())
  await until(async () => (await broken.status()).backend === 'failed')
  assert.match((await broken.status()).error, /代码 4，最后的输出：数据库打不开/)
  assert.equal((await broken.log()).filter((l) => /^error 本机程序没有启动/.test(l)).length, 3, 'every try, and no more')
  assert.match((await (await fetch(at + 'who')).json()).error, /没有运行/)
})

test('after a crash it comes back by itself, and it stays down once somebody stopped it', unix, async t => {
  const { agree, open, library, call, key, status, log } = await setup(t)
  await agree()
  const page = await open(), at = await library(page), { pid } = await who(at), { over } = await socket(at)
  assert.equal((await fetch(at + 'crash')).status, 502)
  await until(over)
  const next = await until(async () => (await fetch(at + 'who').then((r) => r.ok ? r.json() : null)), 'it did not come back')
  assert.notEqual(next.pid, pid)
  assert.notEqual(next.headers['x-bohu-token'], undefined)
  assert.ok((await log()).some((l) => /^error 本机程序意外退出：已退出，代码 3/.test(l)))
  await call('plugins:backend', key, false)
  assert.ok(!alive(next.pid))
  assert.deepEqual([(await status()).backend, (await fetch(at + 'who')).status], ['off', 503])
  await wait(150)
  assert.equal((await status()).backend, 'off', 'a page that asks does not bring it back')
  await call('plugins:backend', key, true)
  const third = await who(at)
  // Told to start again while it runs: the new one waits until the old one is gone.
  await call('plugins:backend', key, true)
  assert.ok(!alive(third.pid))
  assert.notEqual((await who(at)).pid, third.pid)
})

test('one that does not leave is ended, and its successor waits for that', unix, async t => {
  const { agree, open, library, place, call, log, service, find, key } = await setup(t, { mode: 'stubborn', times: { end: 400 } })
  await agree()
  const page = await open(), at = await library(page), { pid } = await who(at)
  // A new version while the page is open. The page goes on with it once the user agreed.
  await fs.writeFile(join(place, 'ui/index.html'), 'two')
  assert.equal((await find()).state, 'changed')
  assert.match((await (await fetch(at + 'who')).json()).error, /等待确认/)
  assert.ok(service.isOpen(page.token), 'it may hold unsaved work')
  const from = Date.now()
  await agree()
  const next = await who(at)
  assert.ok(!alive(pid) && next.pid !== pid && Date.now() - from < 5000)
  const seen = await log()
  assert.ok(seen.findIndex((l) => /强制结束/.test(l)) < seen.lastIndexOf('start 本机程序已启动'), 'it holds the database until then')
  assert.ok(seen.some((l) => /强制结束/.test(l)))
  await call('plugins:enable', key, false)
  assert.ok(!service.isOpen(page.token))
  await until(() => !alive(next.pid))
})

test('without a page it ends after a while, unless it stays and the user has such projects', unix, async t => {
  const plain = await setup(t, { times: { idle: 250 } })
  await plain.agree()
  await wait(100)
  assert.equal((await plain.status()).backend, 'off')
  const page = await plain.open(), { pid } = await who(await plain.library(page))
  await plain.call('plugins:close', page.token)
  await wait(80)
  assert.ok(alive(pid), 'the next page may come in a moment')
  await until(() => !alive(pid), 'it stayed')
  assert.equal((await plain.status()).backend, 'off')

  const change = { server: { ...manifest.server, keep: true } }
  let used = false
  const kept = await setup(t, { change, times: { idle: 60 }, uses: () => used })
  assert.deepEqual((await kept.find()).permissions, ['process', 'background'])
  await kept.agree()
  await wait(150)
  assert.equal((await kept.status()).backend, 'off', 'nobody has such a project')
  const opened = await kept.open(), one = await who(await kept.library(opened))
  await kept.call('plugins:close', opened.token)
  await wait(250)
  assert.ok(alive(one.pid), 'once it runs it stays')
  // Not allowed to stay any more: nobody is interrupted, and it ends when it is not needed.
  await kept.call('plugins:permit', kept.key, 'background', false)
  await until(() => !alive(one.pid), 'it went on without the permission')

  used = true
  const waiting = await setup(t, { change, uses: () => used })
  await waiting.agree()
  await until(async () => (await waiting.status()).backend === 'running', 'it did not start by itself')
})

test('a computer it has no program for is told so, and a plugin of a project brings neither', async t => {
  const target = process.platform + '-' + process.arch, elsewhere = target === 'linux-x64' ? 'win32-x64' : 'linux-x64'
  const { find, open, a, call } = await setup(t, { change: { server: { run: { [target]: 'bin/gone', [elsewhere]: 'bin/server.mjs' } } } })
  assert.match((await find()).problems.join(), /没有能在这台电脑上运行的程序.*只支持 (Linux|Windows)/)
  await assert.rejects(open(), /不能运行。server：/)
  await fs.cp(ledger, join(a, '.bohu/plugins/ledger'), { recursive: true })
  const shared = (await call('plugins:list')).find((p: PluginInfo) => p.scope === 'project')
  assert.match(shared.problems.join(), /projects：随项目共享的插件不能带来.*server：随项目共享的插件不能带来/)
})

test('what runs is the copy that was agreed to, and only its program can be started', unix, async t => {
  const { agree, open, library, userData, place } = await setup(t)
  await fs.writeFile(join(place, 'bin/other.mjs'), 'x', { mode: 0o755 })
  await agree()
  await who(await library(await open()))
  const copies = join(userData, 'plugin-runtime/copies'), copy = join(copies, (await fs.readdir(copies))[0], 'bin')
  assert.deepEqual(await Promise.all(['server.mjs', 'other.mjs'].map(async (f) => (await fs.stat(join(copy, f))).mode & 0o111)), [0o111, 0])
})

test('one that came with the application runs where it lies', unix, async t => {
  const { open, library, find, userData, place, call } = await setup(t, { builtin: true })
  const { state, dir, permissions } = await find()
  assert.deepEqual([state, dir, permissions], ['on', place, ['process']])
  assert.equal((await call('plugins:projectKinds'))[0].key, 'builtin:ledger')
  assert.equal((await who(await library(await open()))).device, 'computer')
  assert.ok(!existsSync(join(userData, 'plugin-runtime/builtin/ledger')) && !(await fs.readdir(join(userData, 'plugin-runtime/copies'))).length, 'nothing was copied')
})

test('a check runs it once more with nothing in its folders', unix, async t => {
  const { agree, call, service, key, sent, data, a, status } = await setup(t)
  await agree()
  const checking = service.check(key), [, id, page] = await until(() => sent.find((s) => s[0] === 'plugins:check')) as [string, string, PluginPage]
  const text = await (await service.serve(new Request('cfb://plugin-' + page.token + '/ui/bohu.js'), page.token + '/ui/ui/bohu.js')).text(), seen = await who(JSON.parse(/const program = (".*?")/.exec(text)![1]))
  assert.ok(seen.project !== a && seen.file.endsWith('未命名.ledger') && page.project)
  await call('plugins:checked', id, { errors: [], text: '账本', ready: true })
  const { problems, notes } = await checking
  assert.deepEqual(problems, [])
  assert.match(notes.join(), /opening the books/)
  assert.ok(!alive(seen.pid) && !existsSync(seen.project) && !existsSync(join(data, 'saved')))
  assert.equal((await status()).backend, 'off')
})

test('a phone and the browser edition reach it at the address of the page', unix, async t => {
  const { agree, open, service, a, dir, call, handlers } = await setup(t), forward = service.forward
  await agree()
  const page = await open(), pluginOpen = (token: string) => service.isOpen(token), serve = (req: Request, _: string, rest: string) => service.serve(req, rest)
  const devices = phoneDevices(dir), asked = devices.ask(devices.code(), 'iPhone', '127.0.0.1', '127.0.0.1')!
  devices.answer(asked.id, true)
  const got = devices.collect(asked.id); assert.ok(got.state === 'allowed')
  const phone = phoneServer({ devices, platform: 'darwin', serve, pluginOpen, forward, page: async () => null, knows: () => true, root: () => a, inside: async () => true, conversation: () => undefined, receive: async () => '', settle: async () => {}, opened() {}, changed() {} })
  for (const [name, handler] of handlers) phone.registry.handle(name, handler)
  const local = localServer({ publicDir: dir, platform: 'darwin', serve, pluginOpen, forward })
  await local.listen(0)
  const port = await phone.listen(0, '127.0.0.1'), base = 'http://127.0.0.1:' + port
  t.after(async () => { local.close(); await phone.close() })
  // Asked for on the phone, the page comes from there as well.
  const mine: PluginPage = await (await fetch(base + '/api/call/plugins%3AopenProject', { method: 'POST', headers: { cookie: 'bohu_phone=' + got.token, 'content-type': 'application/json', 'x-client': '0'.repeat(36) }, body: '[]' })).json()
  assert.equal(mine.base, '/plugin/' + mine.token + '/')
  for (const [from, token, device] of [[base, mine.token, 'phone'], ['http://127.0.0.1:' + (local.server.address() as any).port, page.token, 'computer']] as const) {
    const at = from + '/plugin/' + token + '/', library = await (await fetch(at + 'ui/ui/bohu.js', { headers: { Origin: 'null' } })).text()
    assert.equal(JSON.parse(/const program = (".*?")/.exec(library)![1]), at + 'server/')
    const rules = (await fetch(at + 'ui/ui/index.html')).headers.get('Content-Security-Policy')!
    assert.ok(rules.includes(' ' + at.replace('http', 'ws') + 'server/'), 'a socket is another scheme')
    const seen = await who(at + 'server/', { headers: { Origin: 'null', 'X-Bohu-Device': 'computer', cookie: 'bohu_phone=' + got.token } })
    assert.deepEqual([seen.project, seen.device, seen.headers.cookie], [a, device, undefined], from)
    assert.deepEqual([(await fetch(at + 'server/big?size=10')).headers.get('set-cookie'), (await fetch(at + 'server/upload', { method: 'PATCH', body: 'abc' }).then((r) => r.json())).size], [null, 3])
    const { ws, heard } = await socket(at + 'server/')
    ws.send('hi')
    await until(() => heard[1] === 'echo hi')
    assert.equal((await fetch(at + 'server/who', { headers: { Origin: 'https://evil.test' } })).status, 403)
    // By hand, since a browser does not let a page choose these.
    const turned = (headers: string, path = `/plugin/${token}/server/live`) => new Promise<string>((done) => { let text = ''; const to = connect(+new URL(from).port, '127.0.0.1', () => to.write(`GET ${path} HTTP/1.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n${headers}\r\n\r\n`)).on('data', (d) => { text += d; if (text.includes('\r\n')) { done(text.split('\r\n')[0]); to.destroy() } }) as import('node:net').Socket })
    const host = 'Host: ' + new URL(from).host
    assert.match(await turned(host), / 101 /)
    assert.match(await turned('Host: evil.test'), / 403 /)
    assert.match(await turned(host + '\r\nOrigin: https://evil.test'), / 403 /)
    assert.match(await turned(host, '/api/events'), / 404 /)
    assert.match(await turned(host, `/plugin/${'0'.repeat(48)}/server/live`), / 404 /)
    ws.close()
  }
  const held = await socket(base + '/plugin/' + mine.token + '/server/')
  await call('plugins:permit', 'user:ledger', 'process', false)
  await until(held.over, 'the phone went on')
})

test('an application of its own has the program too, also at its address while it is written', unix, async t => {
  const { dir, call, service, sent } = await setup(t), at = join(dir, 'source')
  await fs.cp(ledger, at, { recursive: true })
  await fs.writeFile(join(at, 'plugin.json'), JSON.stringify({ ...manifest, id: 'desk', projects: undefined, app: { entry: 'ui/index.html' } }))
  const key: string = await call('plugins:link', at)
  await call('plugins:enable', key, true, ['process'], { opens: [] })
  void sent
  const page: PluginPage = await call('plugins:openApp', key), text = await (await service.serve(new Request('cfb://plugin-' + page.token + '/ui/ui/bohu.js'), page.token + '/ui/ui/bohu.js')).text()
  const seen = await who(JSON.parse(/const program = (".*?")/.exec(text)![1]))
  assert.deepEqual([seen.project, seen.file], [undefined, undefined], 'it belongs to no project')
  const address: string = await call('plugins:devUrl', key), shown = await fetch(address + 'page/'), base = shown.url.slice(0, shown.url.indexOf('/ui/') + 1)
  assert.match(shown.headers.get('Content-Security-Policy')!, new RegExp('connect-src [^;]*' + base.replace('http', 'ws') + 'server/'))
  assert.equal((await who(base + 'server/', { headers: { Origin: 'null' } })).pid, seen.pid)
  const { ws, heard } = await socket(base + 'server/')
  ws.send('x')
  await until(() => heard[1] === 'echo x')
  ws.close()
})
