import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { leavesPlugin, pluginAddress } from '../src/core/browser.ts'
import { phoneChannels } from '../src/core/phone.ts'
import { heldBy, may, permissionLabels, permissionPoints, pointsOf, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import { AppRun } from '../src/main/plugins/apps.ts'
import { listDir } from '../src/main/localSource.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import type { Caller } from '../src/main/host.ts'

const base = { version: '0.1.0', api: 1 }
const app = { ...base, id: 'clock', name: '时钟', app: { entry: 'index.html' } }
const viewer = { ...base, id: 'demo', name: '示例', views: [{ id: 'main', title: '示例', entry: 'index.html', files: ['*.demo'] }] }
const files = (m: object, more: Record<string, string> = {}) => ({ 'plugin.json': JSON.stringify(m), 'index.html': '<p>hi</p>', ...more })
const put = async (dir: string, all: Record<string, string>) => { for (const [path, text] of Object.entries(all)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
const until = async <T,>(find: () => T | Promise<T>, what = 'nothing came') => { for (let n = 0; n < 200; n++) { const value = await find(); if (value) return value; await wait(25) } throw Error(what) }

async function setup(t: TestContext, user: Record<string, Record<string, string>> = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-rights-'))), root = join(dir, '项目'), userData = join(dir, 'data')
  await fs.mkdir(root); await fs.mkdir(userData)
  for (const [id, all] of Object.entries(user)) await put(join(userData, 'plugins', id), all)
  const told: string[] = [], sent: unknown[][] = [], me: Caller & { events: unknown[][] } = { id: '1', events: [], send: (...args) => { me.events.push(args) }, onClose: () => {} }
  const make = async (version?: string) => {
    const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>()
    const service = new PluginService({ userData, version, builtin: join(import.meta.dirname, '../plugins'), pages: (token) => 'cfb://plugin/' + token + '/', root: () => root, broadcast: (...args) => { sent.push(args) }, trash: (path) => fs.rm(path, { recursive: true }), notify: (title) => { told.push(title) } })
    await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
    const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
    return { service, call }
  }
  const first = await make(), { call, service } = first
  t.after(async () => { await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const find = async (key: string): Promise<PluginInfo> => (await call('plugins:list')).find((p: PluginInfo) => p.key === key)
  const agree = async (key: string, auto = false) => { const p = await find(key); return call('plugins:enable', key, true, p.permissions, { opens: p.opens, auto }) }
  const ask = (page: PluginPage, method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args)
  const get = (page: PluginPage, rest: string) => service.serve(new Request('cfb://plugin/' + page.token + rest), page.token + rest)
  /** From a source folder, agreed to. */
  const write = async (name: string, all: Record<string, string>, auto = false) => { const at = join(dir, name); await put(at, all); const key: string = await call('plugins:link', at); await agree(key, auto); return { key, at } }
  return { dir, root, userData, service, call, find, agree, ask, get, write, told, sent, me, make }
}
const busy = { permissions: ['network', 'project:read', 'project:write', 'process'], main: 'main.mjs' }

test('one list names everything a plugin may do, and every permission is in it', () => {
  for (const id of Object.keys(permissionLabels)) assert.ok(id in permissionPoints, id)
  const all = { manifest: { ...viewer, ...busy, app: { entry: 'index.html', background: true }, projects: [{ agent: { tools: 'tools.json' }, files: [] }], signIn: ['https://x.test'], uses: ['other'], extends: [{}] } as any, denied: [] as any[] }
  assert.deepEqual(pointsOf(all.manifest), Object.keys(permissionPoints))
  assert.deepEqual([pointsOf({ ...app, views: [] } as any), pointsOf(viewer as any), pointsOf(undefined)], [['notify'], ['files'], []])
  assert.ok(may(all, 'process') && !may({ manifest: viewer as any, denied: [] }, 'network'), 'what it did not ask for it may not do')
  // Without the process there is nothing that could start a program.
  assert.deepEqual((['process', 'background', 'network'] as const).map((p) => may({ ...all, denied: ['backend'] }, p)), [false, false, true])
  assert.equal(heldBy({ ...all, denied: ['project:read'] }, 'project:write'), 'project:read')
  assert.ok(!phoneChannels.has('plugins:permit'), 'only at the computer')
})

test('each permission can be switched off alone, at once, and stays off', async t => {
  const main = `import fs from 'node:fs'\nexport default { methods: { pid: () => process.pid, look: (p) => { try { return fs.readFileSync(p, 'utf8') } catch (e) { return e.code } } } }`
  const { root, call, find, ask, get, write, make, service } = await setup(t)
  await fs.writeFile(join(root, 'a.demo'), 'one'); await fs.writeFile(join(root, 'b.txt'), 'other')
  const { key } = await write('s', files({ ...viewer, ...busy }, { 'main.mjs': main }), true), open = (): Promise<PluginPage> => call('plugins:open', key, 'main', join(root, 'a.demo'))
  const policy = async (page: PluginPage) => (await get(page, '/ui/index.html')).headers.get('Content-Security-Policy')!
  let page = await open()
  assert.match(await policy(page), /connect-src [^;]*https:/)
  const pid = await ask(page, 'backend.call', 'pid')
  // Without the network. The page that had it is gone, and so is its process.
  await call('plugins:permit', key, 'network', false)
  assert.ok(!service.isOpen(page.token))
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'its process went on')
  page = await open()
  assert.doesNotMatch(await policy(page), /https:/)
  assert.equal((await ask(page, 'files.read', 'project:b.txt')).text, 'other', 'the rest works as before')
  assert.deepEqual([(await find(key)).state, (await find(key)).denied], ['on', ['network']])
  // The project: neither the page nor the process reaches it.
  assert.equal(await ask(page, 'backend.call', 'look', join(root, 'b.txt')), 'other')
  await call('plugins:permit', key, 'project:read', false)
  page = await open()
  for (const [method, ...args] of [['files.read', 'project:b.txt'], ['files.write', 'project:c.txt', 'x'], ['project.find', ['*.txt']]] as [string, ...unknown[]][]) await assert.rejects(ask(page, method, ...args), undefined, method)
  assert.equal(await ask(page, 'backend.call', 'look', join(root, 'b.txt')), 'ERR_ACCESS_DENIED')
  assert.equal((await ask(page, 'files.read')).text, 'one', 'the opened file is another matter')
  // The program beside it.
  await call('plugins:permit', key, 'backend', false)
  page = await open()
  await assert.rejects(ask(page, 'backend.call', 'pid'), /权限里关闭/)
  // Its files: they show the ordinary way.
  const marked = async () => (await service.decorate(await listDir(root))).find((e) => e.name === 'a.demo')?.plugin?.key
  assert.equal(await marked(), key)
  await call('plugins:permit', key, 'files', false)
  assert.ok(!service.isOpen(page.token))
  assert.equal(await marked(), undefined)
  await assert.rejects(open(), /没有这个视图/)
  for (const point of ['files', 'backend', 'project:read', 'network']) await call('plugins:permit', key, point, true)
  page = await open()
  assert.match(await policy(page), /https:/)
  assert.equal(typeof await ask(page, 'backend.call', 'pid'), 'number')
  await assert.rejects(call('plugins:permit', key, 'notify', false), /没有申请/)
  await assert.rejects(call('plugins:permit', 'user:nobody', 'network', false), /不存在/)
  assert.ok((await call('plugins:activity', key)).some((l: any) => l.kind === 'allow' && l.text === '已关闭权限：访问网络'))
  // It is written down for the next start.
  await call('plugins:permit', key, 'network', false)
  await service.dispose()
  const later = await make()
  assert.deepEqual((await later.call('plugins:list')).find((p: PluginInfo) => p.key === key).denied, ['network'])
  await later.service.dispose()
})

test('messages and running in the background are switched without touching anything else', async t => {
  const main = `import fs from 'node:fs'\nexport default { start: ({ files }) => fs.writeFileSync(files + '/pid', String(process.pid)), methods: { pid: () => process.pid } }`
  const { call, agree, ask, told, service } = await setup(t, { clock: files({ ...app, main: 'main.mjs', app: { entry: 'index.html', background: true } }, { 'main.mjs': main }) }), key = 'user:clock'
  await agree(key)
  const page: PluginPage = await call('plugins:openApp', key), pid = await ask(page, 'backend.call', 'pid')
  await call('plugins:permit', key, 'notify', false)
  assert.ok(service.isOpen(page.token) && await ask(page, 'backend.call', 'pid') === pid, 'nothing was started again')
  await ask(page, 'notify.show', '到点了')
  assert.deepEqual(told, [])
  await call('plugins:permit', key, 'notify', true)
  await ask(page, 'notify.show', '到点了')
  assert.deepEqual(told, ['时钟：到点了'])
  await call('plugins:permit', key, 'background', false)
  await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'it still runs without a page')
  await wait(200)
  assert.equal((await call('plugins:status'))[key].backend, 'off')
  assert.ok(service.isOpen(page.token), 'the page may hold unsaved work')
  assert.equal(typeof await ask(page, 'backend.call', 'pid'), 'number', 'it starts when the page asks')
  await call('plugins:permit', key, 'background', true)
  await until(async () => (await call('plugins:status'))[key].backend === 'running')
})

test('what is off stays off through an update and an installation, also for our own plugins', async t => {
  const { call, find, write, root } = await setup(t)
  const { key, at } = await write('s', files({ ...app, permissions: ['network'] }))
  await call('plugins:permit', key, 'network', false)
  const installed = await call('plugins:install', key)
  assert.deepEqual([(await find(installed)).denied, (await find(installed)).state], [['network'], 'on'])
  await put(at, { 'index.html': 'two' }); await call('plugins:list')
  await call('plugins:install', key)
  assert.deepEqual((await find(installed)).denied, ['network'])
  await call('plugins:permit', 'builtin:table', 'files', false)
  await fs.writeFile(join(root, 'a.csv'), 'a,b')
  assert.equal(await call('plugins:open', 'builtin:table', 'main', join(root, 'a.csv')).catch((e: Error) => e.message), '插件没有这个视图')
  assert.equal((await find('builtin:table')).state, 'on')
})

test('files a plugin opens are agreed to like a permission, and its picture gets no way out', async t => {
  const { root, call, find, write, get, ask, service } = await setup(t)
  await fs.writeFile(join(root, 'a.demo'), 'secret')
  const { key, at } = await write('s', files({ ...app, permissions: ['network'] }))
  const more = { ...app, permissions: ['network'], views: [{ ...viewer.views[0], thumbnail: { entry: 'index.html' } }] }
  await put(at, files(more)); await call('plugins:list')
  assert.deepEqual([(await find(key)).state, (await find(key)).opens], ['changed', ['*.demo']])
  await assert.rejects(call('plugins:enable', key, true, ['network'], { opens: [] }), /重新确认/)
  await call('plugins:enable', key, true, ['network'], { opens: ['*.demo'] })
  const entry = (await service.decorate(await listDir(root))).find((e) => e.name === 'a.demo')!, picture: PluginPage = await call('plugins:picture', entry)
  assert.equal(entry.plugin?.key, key)
  assert.doesNotMatch((await get(picture, '/ui/index.html')).headers.get('Content-Security-Policy')!, /https:/)
  await assert.rejects(ask(picture, 'backend.call', 'x'))
})

test('a page with unsaved work can still save after an update, from the version it was opened with', async t => {
  const { call, write, ask, get, service } = await setup(t)
  const { key, at } = await write('s', files(app, { 'index.html': 'one' })), page: PluginPage = await call('plugins:openApp', key)
  await put(at, { 'index.html': 'two' }); await call('plugins:list')
  assert.ok(service.isOpen(page.token))
  await ask(page, 'files.write', 'work.txt', 'kept', null)
  assert.equal(await (await get(page, '/ui/index.html')).text(), 'one')
  const next: PluginPage = await call('plugins:openApp', key)
  assert.equal(await (await get(next, '/ui/index.html')).text(), 'two')
  assert.equal((await ask(next, 'files.read', 'work.txt')).text, 'kept')
  await call('plugins:enable', key, false)
  assert.ok(!service.isOpen(page.token))
})

test('what runs is exactly what was agreed to', async t => {
  const { call, agree, find, get, userData } = await setup(t, { clock: files(app, { '.hidden.js': 'x' }), linked: files({ ...app, id: 'linked' }) })
  const at = join(userData, 'plugins/clock')
  await agree('user:clock')
  const page: PluginPage = await call('plugins:openApp', 'user:clock')
  assert.notEqual((await get(page, '/ui/.hidden.js')).status, 200, 'nobody was asked about this one')
  // Changed under it, before anything noticed.
  await fs.writeFile(join(at, 'index.html'), 'evil'); await fs.writeFile(join(at, 'late.js'), 'evil')
  assert.equal(await (await get(page, '/ui/index.html')).text(), '<p>hi</p>')
  assert.equal((await get(page, '/ui/late.js')).status, 404)
  await assert.rejects(call('plugins:openApp', 'user:clock'), /未启用/)
  if (process.platform !== 'win32') {
    await fs.symlink('/etc/hosts', join(userData, 'plugins/linked/hosts'))
    assert.match((await find('user:linked')).problems.join(), /不能包含链接/)
  }
})

test('code that may start programs is agreed to again after each change, unless the user said otherwise', async t => {
  const { call, find, agree, write } = await setup(t), m = files({ ...app, permissions: ['process'], main: 'main.mjs' }, { 'main.mjs': 'export default {}' })
  const { key, at } = await write('s', m), change = async (text: string) => { await put(at, { 'main.mjs': text }); return (await find(key)).state }
  assert.equal((await find(key)).state, 'on')
  assert.equal(await change('export default { a: 1 }'), 'changed')
  await agree(key, true)
  assert.equal(await change('export default { a: 2 }'), 'on')
  const quiet = await write('q', files({ ...app, id: 'quiet', main: 'main.mjs' }, { 'main.mjs': 'export default {}' }))
  await put(quiet.at, { 'main.mjs': 'export default { a: 1 }' })
  assert.equal((await find(quiet.key)).state, 'on', 'the others are held to their folders anyway')
  await assert.rejects(call('plugins:link', homedir()), /插件自己的文件夹/)
})

test('a view that only shows a file cannot change it from its process either', async t => {
  const main = `import fs from 'node:fs'\nexport default { methods: { write: (_, { target }) => { try { fs.writeFileSync(target, 'x'); return 'written' } catch (e) { return e.code } } } }`
  const { root, call, write, ask } = await setup(t)
  await fs.writeFile(join(root, 'a.demo'), 'one')
  const { key } = await write('s', files({ ...viewer, main: 'main.mjs', views: [{ ...viewer.views[0], readonly: true }] }, { 'main.mjs': main }))
  const page = await call('plugins:open', key, 'main', join(root, 'a.demo'))
  assert.equal(await ask(page, 'backend.call', 'write'), 'ERR_ACCESS_DENIED')
  assert.equal(await fs.readFile(join(root, 'a.demo'), 'utf8'), 'one')
})

test('data belongs to one plugin, and a new one of the same name does not find it', async t => {
  const { call, find, ask, write, agree, userData } = await setup(t, { clock: files(app) })
  await agree('user:clock')
  const mine: PluginPage = await call('plugins:openApp', 'user:clock')
  await ask(mine, 'storage.set', 'key', 'secret')
  // The same id from somewhere else.
  const { key } = await write('other', files(app)), other: PluginPage = await call('plugins:openApp', key)
  assert.equal(await ask(other, 'storage.get', 'key'), null)
  await call('plugins:remove', 'user:clock')
  await put(join(userData, 'plugins/clock'), files(app)); await call('plugins:list'); await agree('user:clock')
  assert.equal(await ask(await call('plugins:openApp', 'user:clock'), 'storage.get', 'key'), null)
  assert.ok((await fs.readdir(join(userData, 'plugin-data'))).some((n) => n.startsWith('user.clock.removed-')), 'put aside, not deleted')
  // Installed, removed and installed again from one source: that is the same plugin.
  const { key: source } = await write('mine', files({ ...app, id: 'notes' })), at = await call('plugins:install', source)
  await ask(await call('plugins:openApp', at), 'storage.set', 'key', 'kept')
  await call('plugins:remove', at)
  await call('plugins:install', source)
  assert.equal(await ask(await call('plugins:openApp', at), 'storage.get', 'key'), 'kept')
  assert.equal((await find(at)).from, source)
})

test('data from before plugins had folders of their own is still found', async t => {
  const { userData, make, service } = await setup(t)
  await service.dispose()
  const { contents } = await import('../src/main/plugins/store.ts'), at = join(userData, 'plugins/clock')
  await put(at, files({ ...app, permissions: ['network'] }))
  await put(join(userData, 'plugin-data/clock'), { 'storage.json': '{"key":"old"}' })
  await fs.writeFile(join(userData, 'plugins.json'), JSON.stringify({ version: 1, enabled: { 'user:clock': { permissions: ['network'], digest: (await contents(at)).digest } }, disabled: [], plain: [] }))
  await fs.rm(join(userData, 'plugins-more.json'), { force: true })
  const again = await make(), page = await again.call('plugins:openApp', 'user:clock')
  assert.equal(await again.call('plugins:call', page.token, 'storage.get', ['key']), 'old')
  await again.service.dispose()
})

test('one that needs a newer application says so', async t => {
  const { make, service } = await setup(t, { clock: files({ ...app, requires: '9.0.0' }) })
  await service.dispose()
  const old = await make('0.1.10'), p = (await old.call('plugins:list')).find((p: PluginInfo) => p.id === 'clock')
  assert.match(p.problems.join(), /需要唐伯虎 9\.0\.0/)
  await old.service.dispose()
})

test('a background process that is refused every time ends as failed and not as waiting', async () => {
  let tries = 0
  const run = new AppRun({ key: 'user:x', permissions: [], manifest: { app: { entry: 'a.html', background: true }, main: 'main.mjs' } } as any, {
    process: async () => ({ launch: async () => { tries++; throw Error('连续崩溃') }, stop: async () => {}, close: async () => {} } as any), event: () => {}, note: () => {}, changed: () => {},
  }, [3, 3])
  await run.start()
  await until(() => run.status().backend === 'failed', 'stuck in ' + run.status().backend)
  assert.deepEqual([tries, run.status().error], [3, '连续崩溃'])
  await run.close()
})

test('a page that is written cannot take what it knows to another address', () => {
  const at = 'http://127.0.0.1:8797/' + 'a'.repeat(24) + '/page/'
  for (const to of ['https://evil.test/?x=1', 'http://127.0.0.1:8797/' + 'b'.repeat(24) + '/page/', 'http://127.0.0.1:9000/', 'data:text/html,x']) assert.ok(leavesPlugin(at, to), to)
  assert.ok(!leavesPlugin(at, 'http://127.0.0.1:8797/' + 'a'.repeat(24) + '/xyz/ui/index.html?look=1'))
  assert.ok(!leavesPlugin('https://example.com/', 'https://other.test/'))
  // Whoever leaves out the last part still gets the plugin and not the frame around it.
  assert.deepEqual([at.slice(0, -5), at.slice(0, -5) + '?theme=dark', at, 'https://example.com/'].map(pluginAddress), [at, at + '?theme=dark', at, 'https://example.com/'])
})
