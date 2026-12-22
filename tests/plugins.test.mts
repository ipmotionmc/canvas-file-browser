import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { lintManifest, matchesName, pluginManifest, type PluginPage } from '../src/core/plugins.ts'
import { PluginFiles } from '../src/main/plugins/files.ts'
import { PluginProcess } from '../src/main/plugins/process.ts'
import { runner } from '../src/main/plugins/page.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import { listDir } from '../src/main/localSource.ts'
import type { Caller } from '../src/main/host.ts'

const manifest = { id: 'demo', name: '示例', version: '0.1.0', api: 1, views: [{ id: 'main', title: '示例', entry: 'index.html', files: ['*.demo'] }] }
async function setup(t: TestContext, plugins: Record<string, Record<string, string>> = {}) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugins-')))
  const root = join(base, '项目'), userData = join(base, 'data')
  await fs.mkdir(root); await fs.mkdir(userData)
  const put = async (dir: string, files: Record<string, string>) => { for (const [path, text] of Object.entries(files)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
  for (const [id, files] of Object.entries(plugins)) await put(join(root, '.bohu', 'plugins', id), files)
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), sent: unknown[][] = []
  let current: string | null = root
  const service = new PluginService({ userData, builtin: join(import.meta.dirname, '../plugins'), pages: (token) => 'cfb://plugin/' + token + '/', root: () => current, broadcast: (...args) => { sent.push(args) } })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(base, { recursive: true, force: true }) })
  const window = (id: string): Caller & { events: unknown[][]; leave(): void } => { const events: unknown[][] = [], ends: (() => void)[] = []; return { id, events, send: (...args) => { events.push(args) }, onClose: (fn) => { ends.push(fn) }, leave: () => ends.forEach((f) => f()) } }
  const me = window('1')
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
  return { base, root, userData, service, sent, put, call, me, window, handlers, move: (path: string | null) => { current = path } }
}
const files = (m: object = manifest, more: Record<string, string> = {}) => ({ 'plugin.json': JSON.stringify(m), 'index.html': '<p>hi</p>', ...more })

test('manifest problems are all reported, in words', () => {
  const has = (path: string) => path === 'index.html'
  assert.deepEqual(lintManifest(manifest, has).problems, [])
  const bad = { ...manifest, main: 'main.mjs', views: [{ ...manifest.views[0], folders: ['x*'], create: '新建', files: ['a*'] }, manifest.views[0]] }
  const { problems } = lintManifest(bad, has)
  assert.equal(problems.length, 4)
  assert.match(problems.join(), /找不到 main.mjs.*重复.*二选一/)
  for (const change of [{ id: '../x' }, { id: '..' }, { api: 2 }, { extra: 1 }, { main: '../a.mjs' }, { views: [{ ...manifest.views[0], files: ['*'] }] }, { views: [{ ...manifest.views[0], entry: '.git/a.html' }] }])
    assert.ok(!pluginManifest.safeParse({ ...manifest, ...change }).success, JSON.stringify(change))
  assert.ok(matchesName('*.cut', '旅行.CUT') && !matchesName('*.cut', 'a.cute') && !matchesName('a.b', 'axb'))
})

test('every plugin that ships with the application is valid and complete', async t => {
  const { call } = await setup(t)
  const list = (await call('plugins:list')).filter((p: any) => p.scope === 'builtin')
  assert.deepEqual(list.map((p: any) => p.id), (await fs.readdir(join(import.meta.dirname, '../plugins'))).filter((n) => !n.startsWith('.')).sort())
  assert.deepEqual(list.map((p: any) => [p.id, p.state, p.problems]), list.map((p: any) => [p.id, 'on', []]))
})

test('a project plugin runs only after agreement to its exact content and permissions', async t => {
  const { root, call, service, put } = await setup(t, { demo: files() })
  await fs.writeFile(join(root, 'a.demo'), 'x')
  const mine = async () => (await call('plugins:list')).find((p: any) => p.id === 'demo')
  const key = (await mine()).key
  assert.equal((await mine()).state, 'off')
  assert.equal((await service.decorate(await listDir(root)))[0].plugin, undefined)
  await assert.rejects(call('plugins:open', key, 'main', join(root, 'a.demo')), /未启用/)
  await call('plugins:enable', key, true, [])
  assert.equal((await service.decorate(await listDir(root)))[0].plugin?.view, 'main')
  await put(join(root, '.bohu/plugins/demo'), { 'index.html': 'changed' })
  assert.equal((await mine()).state, 'changed')
  await assert.rejects(call('plugins:open', key, 'main', join(root, 'a.demo')), /未启用/)
  await put(join(root, '.bohu/plugins/demo'), files({ ...manifest, permissions: ['network'] }))
  await assert.rejects(call('plugins:enable', key, true, []), /权限已变化/)
  await call('plugins:enable', key, true, ['network'])
  assert.equal((await mine()).state, 'on')
  await fs.symlink('/etc', join(root, '.bohu/plugins/demo/etc'))
  assert.match((await mine()).problems[0], /不能包含链接/)
})

test('a plugin folder is one item, can be browsed normally again and reports inner changes', async t => {
  const { root, call, service, sent } = await setup(t)
  const dir = join(root, '片子.cut')
  await fs.mkdir(dir)
  await fs.writeFile(join(dir, 'timeline.json'), '{}')
  const at = async () => (await service.decorate(await listDir(root)))[0]
  const first = await at()
  assert.deepEqual([first.kind, first.fileType, first.plugin?.folder, first.childCount], ['file', 'plugin', true, undefined])
  await fs.utimes(join(dir, 'timeline.json'), new Date(), new Date(Date.now() + 60_000))
  assert.ok((await at()).mtime > first.mtime)
  await call('plugins:plain', dir, true)
  assert.deepEqual([(await at()).kind, (await at()).plainFolder], ['dir', true])
  await call('plugins:plain', dir, false)
  const page: PluginPage = await call('plugins:open', first.plugin!.key, 'main', dir)
  sent.length = 0
  await call('plugins:call', page.token, 'files.write', ['media/a.txt', 'hello'])
  assert.deepEqual(sent.find((s) => s[0] === 'fs:changed')?.[1], { root, paths: [root] })
  const made = await call('plugins:create', root, first.plugin!.key, 'main')
  assert.equal(made, join(root, '未命名.cut'))
  await assert.rejects(call('plugins:create', join(root, '.bohu'), first.plugin!.key, 'main'))
})

test('a page reaches only what it was opened with', async t => {
  const { base, root, call, service, window, handlers, me, move } = await setup(t)
  await fs.writeFile(join(root, 'a.srt'), 'one')
  await fs.writeFile(join(root, 'secret.txt'), 'no')
  const page: PluginPage = await call('plugins:open', 'builtin:subtitles', 'main', join(root, 'a.srt'))
  const ask = (method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args)
  const { text, revision } = await ask('files.read')
  assert.equal(text, 'one')
  for (const path of ['secret.txt', '../secret.txt', '/etc/hosts', 'project:secret.txt']) await assert.rejects(ask('files.read', path), undefined, path)
  await fs.writeFile(join(root, 'a.srt'), 'two')
  await assert.rejects(ask('files.write', '', 'three', revision), /别处修改/)
  await assert.rejects(ask('project.media'), /没有访问整个项目/)
  await assert.rejects(ask('backend.call', 'x'), /没有后台/)
  await assert.rejects(ask('ui.toast', 'x'), /没有这个接口/)
  await assert.rejects(ask('constructor'), /没有这个接口/)
  await assert.rejects(ask('files.write', '', 5), /参数无效/)
  await ask('storage.set', 'size', { a: 1 })
  assert.deepEqual(await ask('storage.get', 'size'), { a: 1 })
  assert.equal(await ask('storage.get', 'none'), null)
  // The address is bound to the window that opened it.
  await assert.rejects(Promise.resolve().then(() => handlers.get('plugins:call')!(window('2'), page.token, 'files.read', [])), /已失效/)

  const get = (rest: string) => service.serve(new Request('cfb://plugin/' + rest), rest)
  const html = await get(page.token + '/ui/ui/index.html')
  const policy = html.headers.get('Content-Security-Policy')!
  assert.match(policy, new RegExp(`script-src cfb://plugin/${page.token}/ `))
  assert.match(policy, /default-src 'none'.*sandbox allow-scripts/)
  assert.doesNotMatch(policy, /https:|allow-same-origin/)
  assert.match(await (await get(page.token + '/ui/ui/bohu.js')).text(), /"files.read"/)
  assert.equal(await (await get(page.token + '/file/')).text(), 'two')
  for (const rest of ['/ui/%2e%2e%2f%2e%2e%2fplugins.json', '/ui/../../x', '/file/secret.txt', '/file/..%2fsecret.txt', '/other/x']) assert.notEqual((await get(page.token + rest)).status, 200, rest)
  me.leave()
  assert.equal((await get(page.token + '/ui/ui/index.html')).status, 404)
  const again: PluginPage = await call('plugins:open', 'builtin:subtitles', 'main', join(root, 'a.srt'))
  move(base)
  await assert.rejects(call('plugins:call', again.token, 'files.read', []), /已失效/)
})

test('a table sees its neighbours, its encoding and changes made after a save', async t => {
  const { root, put, call, me } = await setup(t)
  await put(root, { '片/表.csv': '名称\n甲\n', '片/图.png': 'x', '别处.png': 'x' })
  await fs.writeFile(join(root, '片', '旧.csv'), Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6]), Buffer.from('\n'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from('\n')]))
  const page: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '片', '表.csv'))
  assert.deepEqual([page.path, page.bare], ['片/表.csv', true])
  const ask = (method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args)
  const file = await ask('files.read')
  assert.equal(file.utf8, true)
  await ask('files.write', '', '名称\n乙\n', file.revision)
  await new Promise((r) => setTimeout(r, 700))
  me.events.length = 0
  // The save replaced the file. A change to the new one still has to arrive.
  await fs.writeFile(join(root, '片', '表.csv'), '名称\n丙\n')
  for (let n = 0; n < 60 && !me.events.length; n++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(me.events[0]?.slice(1, 3), [page.token, 'change'])
  assert.deepEqual((await ask('project.find', ['*.csv'])).map((f: { path: string }) => f.path).sort(), ['project:片/旧.csv', 'project:片/表.csv'])
  await assert.rejects(ask('project.find', []), /参数无效/)
  // Another file is followed once it was read.
  await put(root, { '资料/角色.csv': '名称\n甲\n' })
  await ask('files.read', 'project:资料/角色.csv')
  me.events.length = 0
  await fs.writeFile(join(root, '资料', '角色.csv'), '名称\n乙\n')
  for (let n = 0; n < 60 && !me.events.length; n++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(me.events[0]?.slice(1, 4), [page.token, 'related', 'project:资料/角色.csv'])
  const old: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '片', '旧.csv'))
  assert.deepEqual(await call('plugins:call', old.token, 'files.read', []).then(({ text, utf8 }: any) => [text, utf8]), ['名称\n中文\n', false])
})

test('links cannot lead out of an opened folder', async t => {
  const { base, root } = await setup(t)
  const target = join(root, 'x.cut')
  await fs.mkdir(target)
  await fs.writeFile(join(base, 'outside.txt'), 'no')
  await fs.symlink(join(base, 'outside.txt'), join(target, 'link.txt'))
  await fs.symlink(base, join(target, 'dir'))
  const scope = { target, folder: true, project: root, readProject: true, writeProject: false, readonly: false }
  const box = new PluginFiles(scope)
  for (const path of ['link.txt', 'dir/outside.txt', 'dir/new.txt', '.hidden', 'a/../../b']) { await assert.rejects(box.read(path)); await assert.rejects(box.write(path, 'x'), undefined, path) }
  await assert.rejects(box.write('project:a.txt', 'x'), /没有访问整个项目/)
  await assert.rejects(new PluginFiles({ ...scope, readonly: true }).write('a.txt', 'x'), /只能查看/)
  assert.ok((await box.write('new/a.txt', 'x', null)).revision)
  await assert.rejects(box.write('new/a.txt', 'y', null), /已存在/)
  assert.deepEqual((await box.list()).map((i) => i.name), ['new'])
})

async function backend(t: TestContext, source: string, more: Partial<ConstructorParameters<typeof PluginProcess>[0]> = {}) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-run-')))
  const at = (name: string) => join(base, name)
  for (const dir of ['plugin', 'data', 'target', 'project']) await fs.mkdir(at(dir))
  await fs.writeFile(at('runner.mjs'), runner)
  await fs.writeFile(at('plugin/main.mjs'), source)
  const events: unknown[][] = []
  const run = new PluginProcess({ runner: at('runner.mjs'), dir: at('plugin'), main: at('plugin/main.mjs'), data: at('data'), target: at('target'), project: at('project'), permissions: ['backend'], onEvent: (...e) => { events.push(e) }, ...more })
  t.after(async () => { await run.close(); await fs.rm(base, { recursive: true, force: true }) })
  return { base, at, run, events }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('plugin logic starts when called, is held to its folders and stops when idle', async t => {
  const { at, run, events } = await backend(t, `import fs from 'node:fs'; import cp from 'node:child_process'
    const attempt = f => { try { f(); return 'ok' } catch (e) { return e.code } }
    export default { methods: {
      probe: ({ outside }, { target, data, project, emit }) => { emit('seen', 1); return { project, env: Object.keys(process.env).filter(k => /TOKEN|SECRET|KEY/i.test(k)),
        target: attempt(() => fs.writeFileSync(target + '/a', 'x')), data: attempt(() => fs.writeFileSync(data + '/a', 'x')), own: attempt(() => fs.writeFileSync(new URL('x', import.meta.url), 'x')),
        outside: attempt(() => fs.readdirSync(outside)), spawn: attempt(() => cp.execSync('id')) } },
      wait: (_, { signal }) => new Promise(done => signal.addEventListener('abort', () => done('stopped'))),
      fail: () => { throw Error('说明') } } }`, { idleMs: 200 })
  process.env.TEST_SECRET_TOKEN = 'x'
  assert.equal(run.running, false)
  assert.deepEqual(await run.call('probe', { outside: at('project') }), { env: [], target: 'ok', data: 'ok', own: 'ERR_ACCESS_DENIED', outside: 'ERR_ACCESS_DENIED', spawn: 'ERR_ACCESS_DENIED' })
  assert.deepEqual(events, [['seen', 1]])
  await assert.rejects(run.call('fail', null), /说明/)
  await assert.rejects(run.call('toString', null), /没有名为/)
  const stop = new AbortController(), waiting = run.call('wait', null, stop.signal)
  await wait(400)
  assert.ok(run.running, 'a running call keeps it alive')
  stop.abort()
  assert.equal(await waiting, 'stopped')
  await wait(700)
  assert.equal(run.running, false)
  await assert.rejects(run.call('fail', null), /说明/)
})

test('a crash is explained, restarts are bounded and nothing is left running', async t => {
  const { run } = await backend(t, `export default { methods: { die: () => { process.exit(3) }, ok: () => 1 } }`)
  for (let i = 0; i < 3; i++) await assert.rejects(run.call('die', null), /已退出/)
  await assert.rejects(run.call('ok', null), /连续崩溃/)
  const broken = await backend(t, `import './missing.mjs'`)
  await assert.rejects(broken.run.call('ok', null), /已退出.*missing/)
  const group = await backend(t, `import { spawn } from 'node:child_process'
    export default { methods: { start: () => spawn('sleep', ['60'], { stdio: 'ignore' }).pid } }`, { permissions: ['backend', 'process'] })
  if (process.platform !== 'win32') {
    const child = await group.run.call('start', null) as number
    assert.ok(alive(child))
    await group.run.close()
    await wait(100)
    assert.ok(!alive(child), 'programs it started stop with it')
  }
})

test('a plugin in development gets its own tools and starts without permissions', async t => {
  const { root, call, service, put } = await setup(t)
  const { key, dir } = await call('plugins:develop', '分镜看板', 'board-1')
  assert.equal(dir, join(root, '.bohu/plugins/board-1'))
  assert.equal((await call('plugins:list')).find((p: any) => p.key === key).state, 'on')
  assert.equal(service.bridge(root), undefined)
  const tools = service.bridge(dir)!
  assert.match(tools.instructions, /board-1[\s\S]*files\.read/)
  assert.deepEqual(JSON.parse((await tools.tools.plugin_check.call({ sample: '不存在.txt' })).text).problems, ['样例不存在：不存在.txt'])
  await put(dir, { 'plugin.json': '{' })
  assert.match((await tools.tools.plugin_check.call({})).text, /不是有效的 JSON/)
  await put(dir, files({ ...manifest, id: 'board-1', main: 'main.mjs' }, { 'main.mjs': 'export default { methods: {} }' }))
  assert.match((await tools.tools.plugin_check.call({})).text, /需要用户/)
  await assert.rejects(call('plugins:develop', 'x', '../evil'))
  await assert.rejects(call('plugins:develop', 'x', 'board-1'), /同名/)
})
