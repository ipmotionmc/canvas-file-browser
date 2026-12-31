import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import vm from 'node:vm'
import { appCall, appManual, appStart, appTopics, lintManifest, pluginCalls, type PluginPage } from '../src/core/plugins.ts'
import { localized, lookTokens, pageSheet } from '../src/core/pluginLook.ts'
import { PluginActivities } from '../src/main/plugins/activity.ts'
import { AppRun } from '../src/main/plugins/apps.ts'
import { pageLibrary } from '../src/main/plugins/page.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import type { Caller } from '../src/main/host.ts'

const manifest = { id: 'clock', name: '时钟', version: '0.1.0', api: 1, app: { entry: 'index.html' } }
const files = (m: object = manifest, more: Record<string, string> = {}) => ({ 'plugin.json': JSON.stringify(m), 'index.html': '<p>hi</p>', ...more })
const put = async (dir: string, all: Record<string, string>) => { for (const [path, text] of Object.entries(all)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
const until = async <T,>(find: () => T | Promise<T>, what = 'nothing came') => { for (let n = 0; n < 200; n++) { const value = await find(); if (value) return value; await wait(25) } throw Error(what) }

/** No project is open unless a test opens one. */
async function setup(t: TestContext, plugins: Record<string, Record<string, string>> = {}) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-apps-')))
  const root = join(base, '项目'), userData = join(base, 'data')
  await fs.mkdir(root); await fs.mkdir(userData)
  for (const [id, all] of Object.entries(plugins)) await put(join(userData, 'plugins', id), all)
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), sent: unknown[][] = [], trashed: string[] = []
  let current: string | null = null
  const service = new PluginService({ userData, pages: (token) => 'cfb://plugin/' + token + '/', root: () => current, broadcast: (...args) => { sent.push(args) }, trash: async (path) => { trashed.push(path); await fs.rm(path, { recursive: true }) } })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(base, { recursive: true, force: true }) })
  const window = (id: string) => { const events: unknown[][] = [], ends: (() => void)[] = []; return { id, events, send: (...args: unknown[]) => { events.push(args) }, onClose: (fn: () => void) => { ends.push(fn) }, leave: () => ends.forEach((f) => f()) } }
  const me = window('1')
  const as = (caller: Caller) => (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(caller, ...args))
  const call = as(me), find = async (id: string) => (await call('plugins:list')).find((p: any) => p.id === id)
  const on = async (id: string) => { const p = await find(id); await call('plugins:enable', p.key, true, p.permissions); return p.key as string }
  return { base, root, userData, service, sent, trashed, call, as, me, window, find, on, open: async (path: string | null) => { current = path; if (path) await service.openRoot(path) } }
}

test('a page of its own is described in the manifest, and mistakes are named', () => {
  const has = (path: string) => path === 'index.html'
  assert.deepEqual(lintManifest(manifest, has).problems, [])
  assert.match(lintManifest({ ...manifest, app: { entry: 'index.html', background: true } }, has).problems.join(), /需要同时填写 main/)
  assert.match(lintManifest({ ...manifest, permissions: ['project:read'] }, has).problems.join(), /不属于任何项目/)
  assert.match(lintManifest({ ...manifest, app: { entry: 'x.html' } }, has).problems.join(), /找不到 x\.html/)
  for (const app of [{ entry: '../a.html' }, { entry: 'index.html', phone: true }]) assert.ok(lintManifest({ ...manifest, app }, has).problems.length, JSON.stringify(app))
  // What a later application brings does not stop it here. A permission nobody knows does.
  const later = lintManifest({ ...manifest, sound: 'x', app: { entry: 'index.html', dock: { side: 1 } } }, has)
  assert.deepEqual([later.problems, later.manifest?.app, later.warnings.map((w) => w.split('：')[0]).sort()], [[], { entry: 'index.html' }, ['app.dock', 'sound']])
  assert.ok(lintManifest({ ...manifest, permissions: ['camera'] }, has).problems.length)
  const names = { ...manifest, description: '看时间', locales: { en: { name: 'Clock' } } }
  assert.deepEqual(lintManifest(names, has).problems, [])
  assert.deepEqual([localized(names as any, 'en'), localized(names as any, 'zh-TW')], [{ name: 'Clock', description: '看时间' }, { name: '时钟', description: '看时间' }])
})

test('a folder that appears is found, asks first, and opens without any project', async t => {
  const { userData, call, find, on, sent, service, open, root, trashed } = await setup(t)
  assert.match(await fs.readFile(join(userData, 'plugins/README.md'), 'utf8'), /# 唐伯虎插件[\s\S]*# 后台程序[\s\S]*## 放在哪/)
  await put(join(userData, 'plugins/clock'), files())
  await until(() => sent.some((s) => s[0] === 'plugins:changed' && (s[1] as string[]).includes('user:clock')), 'the new folder was not noticed')
  assert.equal((await find('clock')).state, 'off')
  await assert.rejects(call('plugins:openApp', 'user:clock'), /未启用/)
  const key = await on('clock'), page: PluginPage = await call('plugins:openApp', key)
  assert.deepEqual([page.app, page.page, page.name, page.path], [true, 'index.html', '时钟', undefined])
  const ask = (method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args)
  // Its own folder, and nothing else.
  assert.deepEqual(await ask('files.list'), [])
  const { revision } = await ask('files.write', 'a/list.json', '[]', null)
  await assert.rejects(ask('files.write', 'a/list.json', '[1]', 'old'), /别处修改/)
  await ask('files.write', 'a/list.json', '[1]', revision)
  assert.equal(await fs.readFile(join(userData, 'plugin-data/user.clock/files/a/list.json'), 'utf8'), '[1]')
  for (const path of ['../storage.json', '/etc/hosts', 'project:x']) await assert.rejects(ask('files.read', path), undefined, path)
  for (const [method, ...args] of [['project.media'], ['settings.get'], ['presets.list'], ['agent.ready'], ['project.find', ['*.csv']]] as [string, ...unknown[]][]) await assert.rejects(ask(method, ...args), /独立界面不能使用/, method)
  await assert.rejects(ask('ui.toast', 'x'), /没有这个接口/)
  // Another project makes no difference to it.
  await open(root)
  assert.equal((await ask('files.read', 'a/list.json')).text, '[1]')
  const get = (rest: string) => service.serve(new Request('cfb://plugin/' + rest), rest)
  assert.equal(await (await get(page.token + '/file/a/list.json')).text(), '[1]')
  assert.equal(await (await get(page.token + '/ui/bohu.css')).text(), pageSheet)
  const css = await get(page.token + '/ui/deep/bohu.css')
  assert.match(css.headers.get('Content-Type')!, /text\/css/)
  for (const rest of ['/site/a', '/web/a', '/file/..%2fstorage.json']) assert.notEqual((await get(page.token + rest)).status, 200, rest)
  assert.ok(service.isOpen(page.token))
  await call('plugins:enable', key, false)
  assert.ok(!service.isOpen(page.token), 'turning it off ends its pages')
  // Gone, and what was agreed to does not hold for the next one of that name.
  await on('clock')
  await call('plugins:remove', key)
  assert.deepEqual(trashed, [join(userData, 'plugins/clock')])
  await put(join(userData, 'plugins/clock'), files())
  await call('plugins:list')
  assert.equal((await find('clock')).state, 'off')
})

test('a plugin inside a project cannot put a page into the sidebar', async t => {
  const { root, open, find } = await setup(t)
  await put(join(root, '.bohu/plugins/clock'), files())
  await open(root)
  assert.match((await find('clock')).problems.join(), /不属于项目/)
})

const counting = `import fs from 'node:fs'
let n = 0
export default {
  start({ files, emit, signal }) { console.log('hello from start'); fs.writeFileSync(files + '/started', String(process.pid)); emit('up', 1); signal.addEventListener('abort', () => fs.writeFileSync(files + '/ended', '1')) },
  methods: { add: () => ++n, tell: (v, { emit }) => emit('news', v), die: () => process.exit(3), fail: () => { throw Error('说明') }, peek: () => { try { return fs.readFileSync('/etc/hosts', 'utf8').length } catch (e) { return e.code } } },
}`

test('all pages share one process, and hear what it says and what the others change', async t => {
  const { on, as, me, window, call, userData } = await setup(t, { clock: files({ ...manifest, main: 'main.mjs' }, { 'main.mjs': counting }) })
  const phone = window('2'), key = await on('clock')
  const [one, two]: PluginPage[] = [await call('plugins:openApp', key), await as(phone)('plugins:openApp', key, true)]
  const ask = (method: string, ...args: unknown[]) => call('plugins:call', one.token, method, args), other = (method: string, ...args: unknown[]) => as(phone)('plugins:call', two.token, method, args)
  assert.deepEqual((await call('plugins:status'))[key].pages, 2)
  assert.deepEqual([await ask('backend.call', 'add'), await other('backend.call', 'add')], [1, 2])
  assert.equal(await ask('backend.call', 'peek'), 'ERR_ACCESS_DENIED')
  assert.equal((await call('plugins:status'))[key].backend, 'running')
  await ask('backend.call', 'tell', 'x')
  for (const [who, page] of [[me, one], [phone, two]] as const) assert.ok(await until(() => who.events.find((e) => e[1] === page.token && e[2] === 'news' && e[3] === 'x')))
  await other('storage.set', 'size', 2)
  assert.equal(await ask('storage.get', 'size'), 2)
  assert.ok(await until(() => me.events.find((e) => e[1] === one.token && e[2] === 'storage' && e[3] === 'size')))
  assert.ok(!phone.events.some((e) => e[2] === 'storage'), 'the page that changed it knows already')
  await other('files.write', 'n.txt', '1')
  assert.ok(await until(() => me.events.find((e) => e[1] === one.token && e[2] === 'change')), 'the other device sees the new file')
  await assert.rejects(ask('backend.call', 'fail'), /说明/)
  phone.leave()
  assert.equal((await call('plugins:status'))[key].pages, 1)

  // What happened can be read, and the plugin cannot reach it.
  const lines = await call('plugins:activity', key), all = lines.map((l: any) => `${l.kind}${l.phone ? '*' : ''} ${l.text}`)
  for (const line of ['allow 已启用', 'open 打开界面', 'open* 打开界面', 'start 后台已启动', 'log hello from start', 'call add', 'call* add', 'write* 写入 n.txt', 'error fail：说明', 'close* 关闭界面']) assert.ok(all.includes(line), line + ' in\n' + all.join('\n'))
  assert.ok(lines.find((l: any) => l.text === 'add').ms >= 0)
  await assert.rejects(call('plugins:activity', 'user:../../x'), /不存在/)
  await until(() => fs.readFile(join(userData, 'plugin-activity/user-clock.json'), 'utf8').catch(() => ''), 'not saved')
  await call('plugins:clearActivity', key)
  assert.deepEqual(await call('plugins:activity', key), [])
})

test('a background process starts by itself, is told to end, and follows its code', async t => {
  const { on, call, userData, service, find } = await setup(t, { clock: files({ ...manifest, main: 'main.mjs', app: { entry: 'index.html', background: true } }, { 'main.mjs': counting }) })
  assert.deepEqual((await find('clock')).permissions, ['backend', 'background'])
  const at = (name: string) => join(userData, 'plugin-data/user.clock/files', name), read = (name: string) => fs.readFile(at(name), 'utf8').catch(() => '')
  await wait(300)
  assert.equal(await read('started'), '', 'not before the user agreed')
  const key = await on('clock'), first = await until(() => read('started'), 'did not start')
  await until(async () => (await call('plugins:status'))[key].backend === 'running')
  await call('plugins:backend', key, false)
  assert.equal(await read('ended'), '1')
  assert.equal((await call('plugins:status'))[key].backend, 'off')
  await call('plugins:backend', key, true)
  assert.notEqual(await until(async () => { const now = await read('started'); return now !== first && now }), first)
  // Different content has to be agreed to again, and until then nothing runs.
  await put(join(userData, 'plugins/clock'), { 'main.mjs': counting + '\n' })
  await call('plugins:list')
  assert.equal((await find('clock')).state, 'changed')
  assert.equal((await call('plugins:status'))[key], undefined)
  await service.dispose()
})

test('a new version starts only after the old one has put its things away', async t => {
  const main = (v: number) => `import fs from 'node:fs'\nexport default { start({ files, signal }) { fs.appendFileSync(files + '/order', 'start ${v}\\n'); signal.addEventListener('abort', () => setTimeout(() => fs.appendFileSync(files + '/order', 'end ${v}\\n'), 150)) }, methods: { hi: () => ${v} } }`
  const { base, call, userData } = await setup(t), { key, dir } = await call('plugins:develop', 'x', 'order', join(base, 's'))
  const write = (v: number) => put(join(dir, 'plugin'), files({ ...manifest, id: 'order', main: 'main.mjs', app: { entry: 'index.html', background: true } }, { 'main.mjs': main(v) }))
  const order = () => fs.readFile(join(userData, 'plugin-data', key.replace(':', '.'), 'files/order'), 'utf8').catch(() => '')
  await write(1); await call('plugins:list'); await call('plugins:enable', key, true, ['backend', 'background'])
  await until(order)
  await write(2); await call('plugins:list')
  // The page is loaded again at once and asks right away.
  const page: PluginPage = await call('plugins:openApp', key)
  assert.equal(await call('plugins:call', page.token, 'backend.call', ['hi']), 2)
  assert.equal(await order(), process.platform === 'win32' ? await order() : 'start 1\nend 1\nstart 2\n')
})

test('a background process that ends comes back later and later, then stays down with a reason', async () => {
  let up: (running: boolean, problem?: string) => void = () => {}, launches = 0
  const notes: string[] = []
  const run = new AppRun({ key: 'user:x', manifest: { app: { entry: 'a.html', background: true }, main: 'main.mjs' } } as any, {
    process: async (_, on) => { up = on.state; return { launch: async () => { launches++; up(true); setTimeout(() => up(false, '代码 1'), 2) }, stop: async () => {}, close: async () => {} } as any },
    event: () => {}, note: (_, kind) => { notes.push(kind) }, changed: () => {},
  }, [5, 5, 5])
  await run.start()
  await until(() => run.status().backend === 'failed')
  assert.deepEqual([launches, run.status().error], [4, '代码 1'])
  assert.equal(notes.filter((n) => n === 'error').length, 4)
  await run.start()
  assert.equal(run.status().backend, 'running', 'somebody can start it again')
  await run.close()
  await wait(30)
  assert.equal(launches, 5, 'nothing comes back after the end')
})

test('activity counts repeats, survives a restart and stays small', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'activity-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const book = new PluginActivities(dir, () => {})
  for (let n = 0; n < 3; n++) { book.note('user:a', 'call', 'poll', { ms: n }); book.note('user:a', 'call', 'other') }
  assert.deepEqual((await book.list('user:a')).map((l) => [l.text, l.n, l.ms]), [['poll', 3, 2], ['other', 3, undefined]])
  await book.flush()
  const later = new PluginActivities(dir, () => {})
  later.note('user:a', 'log', 'new')
  const list = await later.list('user:a')
  assert.deepEqual(list.map((l) => l.text), ['poll', 'other', 'new'])
  assert.equal(new Set(list.map((l) => l.id)).size, 3)
  for (let n = 0; n < 5000; n++) later.note('user:b', 'log', 'line ' + n)
  const flood = await later.list('user:b')
  assert.ok(flood.length <= 200 && flood.some((l) => /已省略/.test(l.text)), 'a plugin that prints without end is cut short')
  await later.flush()
})

test('an ordinary conversation hears one line about plugins, and the rest is read piece by piece where one is written', async t => {
  const { base, service, call, sent, userData, find } = await setup(t)
  const { plugin_new, ...rest } = service.offerTool()
  assert.deepEqual(rest, {})
  assert.ok(plugin_new.description.length < 260 && !/plugin\.json|bohu\./.test(plugin_new.description))
  assert.equal((await plugin_new.call({ name: '番茄钟', wish: '二十五分钟' })).success, true)
  assert.deepEqual(sent.find((s) => s[0] === 'plugins:offer')?.[1], { name: '番茄钟', wish: '二十五分钟' })
  await assert.rejects(plugin_new.call({ name: '', wish: 'x' }))
  assert.equal((await call('plugins:list')).length, 0, 'the tool itself makes nothing')

  // Asked in a folder with the source of a plugin, it has all it needs, and only there.
  const { key, dir } = await call('plugins:develop', '番茄钟', 'pomodoro', join(base, '我的插件'))
  assert.equal(dir, join(base, '我的插件/番茄钟'))
  assert.deepEqual([(await find('pomodoro')).state, (await find('pomodoro')).scope], ['on', 'dev'])
  for (const other of [base, join(userData, 'plugins'), join(userData, 'plugins/pomodoro')]) assert.equal(service.bridge(other), undefined, other)
  const tools = service.bridge(join(dir, 'plugin'))!
  assert.deepEqual(Object.keys(tools.tools), ['plugin_check', 'plugin_guide', 'plugin_log'])
  assert.ok(tools.instructions.includes(appStart) && !tools.instructions.includes(appTopics.backend.text))
  assert.ok(appStart.length < appManual.length * .7, 'most of it waits until it is needed')
  assert.match((await tools.tools.plugin_guide.call({ topic: 'backend' })).text, /background/)
  await assert.rejects(tools.tools.plugin_guide.call({ topic: 'x' }))
  assert.match((await tools.tools.plugin_log.call({})).text, /还没有记录/)
  // New permissions need an answer, also for one that is written here.
  await put(join(dir, 'plugin'), files({ ...manifest, id: 'pomodoro', main: 'main.mjs' }, { 'main.mjs': counting }))
  assert.match((await tools.tools.plugin_check.call({})).text, /需要用户/)
  await call('plugins:enable', key, true, ['backend'])
  // A check has data of its own, which is gone afterwards.
  sent.length = 0
  const checked = tools.tools.plugin_check.call({}), [, id, page] = await until(() => sent.find((s) => s[0] === 'plugins:check')) as [string, string, PluginPage]
  assert.equal(page.app, true)
  await call('plugins:checked', id, { errors: ['x is not defined'], text: '界面', ready: true, over: 40 })
  const result = JSON.parse((await checked).text)
  assert.deepEqual(result.problems, ['x is not defined'])
  assert.match(result.notes.join(), /界面[\s\S]*溢出 40 像素[\s\S]*hello from start/)
  assert.deepEqual((await fs.readdir(join(userData, 'plugin-data')).catch(() => [])), [])
  assert.ok(!(await call('plugins:activity', key)).some((l: any) => l.kind !== 'allow'), 'a check is not something the user did')
})

test('from source to installed: checked after every save, logged beside the source, and apart from what is in use', async t => {
  const { base, root, userData, call, sent, find, me, open } = await setup(t)
  const { key, dir } = await call('plugins:develop', '拍摄: 通告', 'shoot', join(base, '源码')), list = () => call('plugins:list'), left = (name: string) => fs.readFile(join(dir, '.bohu/dev', name), 'utf8').catch(() => '')
  assert.equal(dir, join(base, '源码/拍摄  通告'), 'any name that a folder can have')
  assert.equal((await call('plugins:develop', '拍摄: 通告', 'shoot-2', join(base, '源码'))).dir, dir + ' 2')
  for (const file of ['AGENTS.md', 'CLAUDE.md', 'plugin/plugin.json', '.bohu/dev/guide.md', '.bohu/dev/.gitignore']) assert.ok((await fs.stat(join(dir, file))).isFile(), file)
  assert.ok((await fs.readFile(join(dir, 'AGENTS.md'), 'utf8')).length < 1200, 'the guide is only read by those who need it')
  // Whoever saves gets an answer in a file, without any tool of this application.
  const answer = async (errors: string[]) => { const [, id] = await until(() => sent.find((s) => s[0] === 'plugins:check' && (s[2] as PluginPage).key === key)) as string[]; sent.length = 0; await call('plugins:checked', id, { errors, text: 'x', ready: true }) }
  sent.length = 0
  await put(join(dir, 'plugin'), files({ ...manifest, id: 'shoot' }, { 'index.html': 'one' }))
  await answer(['boom'])
  const first = JSON.parse(await until(async () => await left('check.json')))
  assert.deepEqual([first.ok, first.problems], [false, ['boom']])
  await put(join(dir, 'plugin'), { 'index.html': 'two' })
  await answer([])
  assert.ok(await until(async () => JSON.parse(await left('check.json')).ok))
  // Used while it is written. Its log and data are those of the source.
  const page: PluginPage = await call('plugins:openApp', key), ask = (p: PluginPage, method: string, ...args: unknown[]) => call('plugins:call', p.token, method, args)
  await ask(page, 'files.write', 'a.txt', 'try', null)
  await ask(page, 'log.write', '第一次试用')
  assert.match(await until(async () => { const text = await left('log.txt'); return /第一次试用/.test(text) && text }) as string, /open 打开界面\n[\s\S]*write 写入 a\.txt\n[\s\S]*log 第一次试用\n$/)

  // Installed: a copy of what runs, with empty data and without another question.
  const installed = await call('plugins:install', key), at = (id: string, scope: string) => async () => (await list()).find((p: any) => p.id === id && p.scope === scope)
  assert.equal(installed, 'user:shoot')
  const mine = at('shoot', 'user'), dev = at('shoot', 'dev')
  assert.deepEqual([(await mine()).state, (await mine()).content === (await dev()).content], ['on', true])
  assert.deepEqual((await fs.readdir(join(userData, 'plugins/shoot'))).sort(), ['index.html', 'plugin.json', 'ui'])
  assert.deepEqual((await fs.readdir(join(userData, 'plugins'))).sort(), ['README.md', 'shoot'])
  const real: PluginPage = await call('plugins:openApp', installed)
  assert.deepEqual(await ask(real, 'files.list'), [])
  await ask(real, 'files.write', 'mine.txt', 'keep', null)
  // Work goes on, and what is in use does not notice until it is installed again.
  await put(join(dir, 'plugin'), { 'index.html': 'three' })
  await list()
  assert.equal(await fs.readFile(join(userData, 'plugins/shoot/index.html'), 'utf8'), 'two')
  assert.notEqual((await mine()).content, (await dev()).content)
  await call('plugins:install', key)
  assert.equal(await fs.readFile(join(userData, 'plugins/shoot/index.html'), 'utf8'), 'three')
  assert.equal(await fs.readFile(join(userData, 'plugin-data/user.shoot/files/mine.txt'), 'utf8'), 'keep')
  assert.deepEqual([await fs.readdir(join(userData, 'plugin-data/user.shoot/files')), await fs.readdir(join(userData, 'plugin-data', key.replace(':', '.'), 'files'))], [['mine.txt'], ['a.txt']])
  // Broken source stays in the list with the reason, and cannot replace the good one.
  await put(join(dir, 'plugin'), { 'plugin.json': '{' })
  assert.match((await list()).find((p: any) => p.key === key).problems.join(), /JSON/)
  await assert.rejects(call('plugins:install', key), /能正常运行后/)
  assert.equal((await mine()).state, 'on')
  // Leaving the list touches neither the source nor the installed one.
  await call('plugins:enable', key, false)
  assert.equal(await dev(), undefined)
  assert.ok((await fs.stat(join(dir, 'plugin'))).isDirectory())
  assert.equal((await mine()).state, 'on')
  // Opened as a project it is offered again, and asks like any other.
  await put(join(dir, 'plugin'), files({ ...manifest, id: 'shoot' }))
  await open(dir)
  assert.deepEqual([(await dev()).state, (await dev()).source], ['off', dir])
  await open(root)
  assert.equal(await dev(), undefined)
  void me; void find
})

test('any browser can open what is written, with the same data, and nobody else gets anything', async t => {
  const main = `export default { methods: { twice: (n, { emit }) => { emit('done', n * 2); return n * 2 } } }`
  const { base, call, service, userData } = await setup(t), { key, dir } = await call('plugins:develop', '浏览器', 'browse', join(base, 's'))
  await put(join(dir, 'plugin'), files({ ...manifest, id: 'browse', name: '浏览器', main: 'main.mjs' }, { 'main.mjs': main, 'index.html': 'one' }))
  await call('plugins:list'); await call('plugins:enable', key, true, ['backend'])
  const url: string = await call('plugins:devUrl', key), at = new URL(url)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{24}\/$/)
  assert.ok(service.bridge(dir)!.instructions.includes(url) && service.bridge(dir)!.browser)
  // The page, in the look asked for.
  const around = await fetch(url + '?theme=dark'), frame = /<iframe src="([^"]+)"/.exec(await around.text())![1]
  // The page around it lets nothing but the plugin into its place, so a page without the network cannot leave for one.
  assert.match(around.headers.get('Content-Security-Policy')!, new RegExp(`frame-src ${url};[^]*frame-ancestors 'none'`))
  assert.equal(frame, at.pathname + 'page/?theme=dark')
  const page = await fetch(at.origin + frame), own = page.url.slice(0, page.url.indexOf('/ui/') + 1), look = JSON.parse(new URL(page.url).searchParams.get('look')!)
  assert.deepEqual([page.status, await page.text(), look.theme, Object.keys(look.tokens).length], [200, 'one', 'dark', Object.keys(lookTokens).length])
  assert.match(page.headers.get('Content-Security-Policy')!, /sandbox allow-downloads allow-scripts[^;]*; frame-ancestors http:\/\/127\.0\.0\.1:\d+$/)
  assert.doesNotMatch(page.headers.get('Content-Security-Policy')!, /allow-same-origin/)
  const ask = async (method: string, ...args: unknown[]) => (await fetch(own + 'call', { method: 'POST', body: JSON.stringify({ method, args }) })).json()
  const events = await fetch(own + 'events'), reader = events.body!.getReader(), heard: any[] = []
  void (async () => { for (;;) { const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true })); if (done) return; for (const [, data] of new TextDecoder().decode(value).matchAll(/data: (.+)/g)) heard.push(JSON.parse(data)) } })()
  assert.deepEqual(await ask('backend.call', 'twice', 4), { value: 8 })
  assert.ok(await until(() => heard.find((h) => h.event === 'done' && h.value === 8)))
  assert.deepEqual(Object.keys((await ask('files.write', 'x.txt', 'hi', null)).value), ['revision'])
  assert.equal(await fs.readFile(join(userData, 'plugin-data', key.replace(':', '.'), 'files/x.txt'), 'utf8'), 'hi')
  assert.equal(await (await fetch(own + 'file/x.txt')).text(), 'hi')
  assert.match((await ask('project.media')).error, /独立界面不能使用/)
  assert.match((await ask('files.read', '../storage.json')).error, /路径无效/)
  // Everything else on this computer, and every other plugin, stays out of reach.
  for (const path of ['/', '/' + 'a'.repeat(24) + '/', at.pathname.slice(0, -1) + '0/']) assert.equal((await fetch(at.origin + path)).status, 404, path)
  const { request } = await import('node:http')
  assert.equal(await new Promise((done) => request({ host: '127.0.0.1', port: at.port, path: at.pathname, headers: { host: 'evil.test:' + at.port } }, (r) => { r.resume(); done(r.statusCode) }).end()), 404, 'another name for this computer')
  // A window that changes its look, and a save, reach it too.
  const next = { ...look, skin: 'midnight' }
  await call('plugins:looks', { now: next, light: next, dark: next })
  assert.ok(await until(() => heard.find((h) => h.event === 'look' && h.value.skin === 'midnight')))
  await put(join(dir, 'plugin'), { 'index.html': 'two' }); await call('plugins:list')
  assert.ok(await until(() => heard.find((h) => h.reload)))
  assert.equal(await (await fetch(page.url)).text(), 'two', 'an old address leads to the new version')
  await put(join(dir, 'plugin'), { 'plugin.json': '{' }); await call('plugins:list')
  const broken = await fetch(url + 'page/')
  assert.deepEqual([broken.status, broken.headers.get('refresh')], [503, '2'])
  // Only for what is written here, and the same address after a restart.
  await put(join(userData, 'plugins/clock'), files()); await call('plugins:list')
  assert.equal(await call('plugins:devUrl', 'user:clock'), null)
  const secret = at.pathname
  await service.dispose()
  const again = new PluginService((service as any).options); await again.start({ handle: () => {} })
  t.after(() => again.dispose())
  assert.equal(new URL((again as any).dev.url(key)).pathname, secret)
})

test('a source folder may be arranged in any way, and one that is there already can be opened', async t => {
  const { base, call, root, open, userData } = await setup(t), json = (more: object = {}) => ({ 'plugin.json': JSON.stringify({ ...manifest, ...more }), 'index.html': 'x' })
  const where = async (name: string, all: Record<string, string>) => { const dir = join(base, name); await put(dir, all); const key = await call('plugins:link', dir), p = (await call('plugins:list')).find((p: any) => p.key === key); return { ...p, at: p.dir.slice(dir.length + 1) } }
  const under = (path: string, all: Record<string, string>) => Object.fromEntries(Object.entries(all).map(([k, v]) => [path + '/' + k, v]))
  assert.deepEqual((({ at, state, id }) => [at, state, id])(await where('根目录', json())), ['', 'off', 'clock'])
  assert.equal((await where('vite', { ...under('public', json()), ...under('dist', json()), 'package.json': '{}', 'node_modules/x/plugin.json': '{}' })).at, 'dist', 'what was built comes first')
  assert.equal((await where('自己的结构', under('打包/结果', json()))).at, join('打包', '结果'))
  assert.equal((await where('mono', { ...under('packages/a/src', json()), ...under('packages/a/dist', json()) })).at, join('packages', 'a', 'dist'))
  const empty = await where('还没写', { 'notes.md': '想法' })
  assert.deepEqual([empty.state, /还没有 plugin\.json/.test(empty.problems.join())], ['invalid', true])
  await assert.rejects(call('plugins:link', join(userData, 'plugins')), /安装目录/)
  await assert.rejects(call('plugins:link', 'relative'), /请选择/)
  // Other applications have a plugin.json too.
  await put(root, { 'plugin.json': '{"name":"something else"}' })
  await open(root)
  assert.ok(!(await call('plugins:list')).some((p: any) => p.source === root))
})

test('the page follows theme, skin, language and size, and old pages still get what they know', async () => {
  const posted: any[] = [], root: any = { dataset: {}, style: { values: {} as Record<string, string>, setProperty(n: string, v: string) { this.values[n] = v } }, scrollWidth: 415 }, sheets: any[] = []
  let hear: (event: any) => void = () => {}
  const look = (more: object = {}) => ({ theme: 'light', locale: 'zh-CN', skin: 'jade', motion: 'full', ...more, tokens: { ...Object.fromEntries(Object.keys(lookTokens).map((t) => [t, 'v-' + t])), ...(more as any).tokens } })
  const port = { onmessage: undefined as any, postMessage: (m: any) => { posted.push(m) } }, parent = { postMessage: () => {} }
  const context: any = { URL, URLSearchParams, JSON, Map, Set, Promise, console: { error() {} }, queueMicrotask, parent, innerWidth: 375, addEventListener: (name: string, fn: any) => { if (name === 'message') hear = fn },
    location: { search: '?' + new URLSearchParams({ look: JSON.stringify(look()) }), href: 'cfb://plugin/t/ui/index.html' }, document: { documentElement: root, body: { innerText: 'x' }, head: { prepend: (s: any) => sheets.push(s) }, createElement: () => ({}) } }
  context.window = context
  vm.runInNewContext(pageLibrary, context)
  const { bohu } = context
  assert.deepEqual([root.lang, root.dataset.theme, root.dataset.skin, root.style.values['--accent']], ['zh-CN', 'light', 'jade', 'v-accent'])
  // The newer names give way to a page that uses them for something else.
  assert.match(sheets[0].textContent, /^:where\(:root\)\{.*--radius:v-radius/)
  assert.equal(root.style.values['--radius'], undefined)
  const words = { 'zh-CN': '保存', en: 'Save' }
  assert.equal(bohu.t(words), '保存')
  hear({ source: parent, data: { bohu: 'connect', context: {} }, ports: [port] })
  const heard: any[] = []
  bohu.on('theme', (v: any) => heard.push(['theme', v.theme, v.colors.accent])); bohu.on('look', (v: any) => heard.push(['look', v.locale, v.skin]))
  port.onmessage({ data: { event: 'look', value: look() } })
  assert.deepEqual(heard, [], 'nothing changed')
  port.onmessage({ data: { event: 'look', value: look({ theme: 'dark', locale: 'en', skin: 'midnight', tokens: { accent: '#fff' } }) } })
  assert.deepEqual(heard, [['theme', 'dark', '#fff'], ['look', 'en', 'midnight']])
  assert.deepEqual([bohu.t(words), bohu.look.skin, root.lang, root.style.colorScheme], ['Save', 'midnight', 'en', 'dark'])
  port.onmessage({ data: { event: 'look', value: look({ locale: 'zh-TW' }) } })
  assert.equal(bohu.t(words), '保存', 'the other Chinese before English')
  port.onmessage({ data: { ping: 1, text: true } })
  assert.equal(posted.at(-1).over, 40)
  // Only names a skin can answer for, and nothing written down as a colour.
  for (const [, name] of pageSheet.matchAll(/var\(--([a-z-]+)\)/g)) assert.ok(name in lookTokens, name)
  assert.doesNotMatch(pageSheet, /#[0-9a-f]{3,8}\b/i)
})

test('every call is either for files of a project, for pages of their own, or for both', () => {
  assert.ok(appCall('files.read') && appCall('ui.export') && !appCall('project.media') && !appCall('constructor'))
  for (const [name, spec] of Object.entries(pluginCalls)) assert.equal(name.startsWith('extensions.') ? !appStart.includes(spec.doc) && appTopics.extends.text.includes('- bohu.' + spec.doc) : appStart.includes('- bohu.' + spec.doc), appCall(name), name)
})

test('a backend can show a notification without being allowed to run programs, and not without end', async t => {
  const told: string[][] = [], main = `export default { methods: { ring: (n, { notify }) => { for (let i = 0; i < n; i++) notify('到点了', '休息一下 ' + i) } } }`
  const { on, call, service, sent } = await setup(t, { clock: files({ ...manifest, main: 'main.mjs' }, { 'main.mjs': main }) })
  let choose = () => {}
  ;(service as any).options.notify = (title: string, text: string, chosen: () => void) => { told.push([title, text]); choose = chosen }
  const key = await on('clock'), page: PluginPage = await call('plugins:openApp', key), ask = (method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args)
  await ask('backend.call', 'ring', 2)
  await until(() => told.length === 2)
  await ask('notify.show', '第三条')
  await ask('notify.show', '太多了')
  assert.deepEqual(told, [['时钟：到点了', '休息一下 0'], ['时钟：到点了', '休息一下 1'], ['时钟：第三条', '']])
  assert.ok((await call('plugins:activity', key)).some((l: any) => /最多三条.*太多了/.test(l.text)))
  choose()
  assert.deepEqual(sent.at(-1), ['plugins:reveal', key])
  // Whether it runs is asked quietly: an agent that reads the log would try to repair the question.
  await call('plugins:clearActivity', key)
  await (await (service as any).apps.get(key).process()).call('__check__', null)
  assert.ok(!(await call('plugins:activity', key)).some((l: any) => /__check__/.test(l.text)))
})

test('a plugin for another system says so instead of starting, and an end is told where no signal exists', async t => {
  const other = process.platform === 'win32' ? 'darwin' : 'win32'
  const { find, on } = await setup(t, { clock: files({ ...manifest, platforms: [other] }), here: files({ ...manifest, id: 'here', platforms: [process.platform] }) })
  assert.match((await find('clock')).problems.join(), other === 'win32' ? /只支持 Windows/ : /只支持 macOS/)
  await assert.rejects(on('clock'), /有问题/)
  await on('here')
  assert.equal((await find('here')).state, 'on')
  // What Windows does: a message instead of a signal.
  const { fork } = await import('node:child_process'), { runner } = await import('../src/main/plugins/page.ts')
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-end-')))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  await put(base, { 'runner.mjs': runner, 'main.mjs': `import fs from 'node:fs'\nexport default { start: ({ files, signal }) => signal.addEventListener('abort', () => fs.writeFileSync(files + '/ended', '1')) }` })
  const child = fork(join(base, 'runner.mjs'), [JSON.stringify({ main: join(base, 'main.mjs'), context: { files: base } })], { detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] })
  await new Promise((done) => child.once('message', done))
  await wait(50)
  child.send({ stop: true })
  assert.equal(await new Promise((done) => child.once('exit', done)), 0)
  assert.equal(await fs.readFile(join(base, 'ended'), 'utf8'), '1')
})
