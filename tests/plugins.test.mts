import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { isLook, lintManifest, matchesName, pluginManifest, type PluginPage } from '../src/core/plugins.ts'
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
  const options: ConstructorParameters<typeof PluginService>[0] = { userData, builtin: join(import.meta.dirname, '../plugins'), pages: (token) => 'cfb://plugin/' + token + '/', root: () => current, broadcast: (...args) => { sent.push(args) } }
  const service = new PluginService(options)
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(base, { recursive: true, force: true }) })
  const window = (id: string): Caller & { events: unknown[][]; leave(): void } => { const events: unknown[][] = [], ends: (() => void)[] = []; return { id, events, send: (...args) => { events.push(args) }, onClose: (fn) => { ends.push(fn) }, leave: () => ends.forEach((f) => f()) } }
  const me = window('1')
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
  return { base, root, userData, options, service, sent, put, call, me, window, handlers, move: (path: string | null) => { current = path } }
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

test('a plugin brings its own icon and picture, shown before it may run', async t => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16" stroke="currentColor"/></svg>', png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const look = { icon: 'icon.svg', cover: 'art/cover.png', color: '#3f86c9' }, with_ = (l: object) => ({ ...files(), 'plugin.json': JSON.stringify({ ...JSON.parse(files()['plugin.json']), look: l }) })
  const { root, call, put } = await setup(t, { demo: { ...with_(look), 'icon.svg': svg } })
  const dir = join(root, '.bohu/plugins/demo'), mine = async () => (await call('plugins:list')).find((p: any) => p.id === 'demo')
  assert.match((await mine()).problems.join(), /look\.cover：找不到 art\/cover\.png/)
  await fs.mkdir(join(dir, 'art')); await fs.writeFile(join(dir, 'art/cover.png'), png)
  const plugin = await mine(), get = (kind: string, key = plugin.key) => call('plugins:look', key, kind)
  assert.deepEqual([plugin.state, plugin.problems, plugin.manifest.look], ['off', [], look])
  assert.equal(Buffer.from(await get('icon')).toString(), svg)
  assert.ok(Buffer.from(await get('cover')).equals(png))
  for (const kind of ['main', '../plugin.json', '__proto__']) assert.equal(await get(kind), null)
  assert.equal(await get('icon', 'user:none'), null)
  // The picture belongs to what was agreed to.
  await call('plugins:enable', plugin.key, true, [])
  await put(dir, { 'icon.svg': svg.replace('4 4', '5 5') })
  assert.equal((await mine()).state, 'changed')
  // The name does not make a picture, size is limited, and a link leads nowhere.
  await put(dir, { 'icon.svg': 'secret text' })
  assert.match((await mine()).problems.join(), /look\.icon：icon\.svg 不是有效的图片/)
  assert.equal(await get('icon'), null)
  await put(dir, { 'icon.svg': svg + ' '.repeat(300_000) })
  assert.match((await mine()).problems.join(), /最大 256 KB/)
  await put(dir, { 'icon.svg': svg }); await mine()
  await fs.writeFile(join(root, 'other.svg'), svg); await fs.rm(join(dir, 'icon.svg')); await fs.symlink(join(root, 'other.svg'), join(dir, 'icon.svg'))
  assert.equal(await get('icon'), null)
  const starts = { 'a.png': [0x89, 0x50, 0x4e, 0x47], 'a.jpg': [0xff, 0xd8, 0xff, 0xe0], 'a.webp': [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50] }
  for (const name of Object.keys(starts)) for (const [real, bytes] of Object.entries(starts)) assert.equal(isLook(name, Uint8Array.from(bytes)), name === real, name + ' with the content of ' + real)
  for (const bad of [{ icon: '../a.svg' }, { icon: 'a.gif' }, { cover: 'https://x/a.png' }, { color: 'red' }, { color: '#fff);background:url(x' }, { other: 1 }])
    assert.ok(!pluginManifest.safeParse({ ...manifest, look: bad }).success, JSON.stringify(bad))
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
  // Its own save is no news. Someone else writing a moment later is.
  me.events.length = 0
  await ask('files.write', '', '名称\n丁\n', (await ask('files.read')).revision)
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(me.events.length, 0)
  await ask('files.write', '', '名称\n戊\n', (await ask('files.read')).revision)
  await fs.writeFile(join(root, '片', '表.csv'), '名称\n别人改的\n')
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

test('settings travel in the hidden folder beside a file, survive a rename and never follow links', async t => {
  const { base, root, put, call } = await setup(t)
  await put(root, { '片/表.csv': 'a\n1\n' })
  const open = async (name: string) => { const page: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '片', name)); return (method: string, ...args: unknown[]) => call('plugins:call', page.token, method, args) }
  let ask = await open('表.csv')
  assert.equal(await ask('settings.get'), null)
  const first = await ask('settings.set', { list: [1] }, null)
  await assert.rejects(ask('settings.set', { list: [2] }, null), /别处修改/)
  assert.deepEqual((await ask('settings.get')), { value: { list: [1] }, revision: first.revision })
  await assert.rejects(ask('settings.set', 'x'.repeat(300_000)), /256 KB/)
  assert.deepEqual((await fs.readdir(join(root, '片'))).sort(), ['.canvas', '表.csv'])
  assert.equal(await fs.stat(join(root, '片', '.canvas', '.gitignore')).catch(() => null), null, 'the folder decides itself what git sees')
  await fs.rename(join(root, '片', '表.csv'), join(root, '片', '新.csv'))
  ask = await open('新.csv')
  assert.deepEqual([await ask('settings.get'), await ask('settings.lost')], [null, [{ name: '表.csv', value: { list: [1] } }]])
  await assert.rejects(ask('settings.adopt', '../../x'), /没有可以接管/)
  assert.deepEqual((await ask('settings.adopt', '表.csv')).value, { list: [1] })
  assert.deepEqual(await ask('settings.lost'), [])
  await fs.rm(join(root, '片', '.canvas'), { recursive: true })
  await fs.mkdir(join(base, 'outside'), { recursive: true })
  await fs.symlink(join(base, 'outside'), join(root, '片', '.canvas'))
  await assert.rejects(ask('settings.set', { list: [3] }, null), /隐藏目录/)
  assert.deepEqual(await fs.readdir(join(base, 'outside')), [])
})

test('settings of another file need the project permission and reach the page that shows it', async t => {
  const { root, put, call, me } = await setup(t)
  await put(root, { '甲.csv': 'a\n1\n', '乙.csv': 'a\n1\n', 'a.srt': 'x' })
  const one: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '甲.csv')), two: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '乙.csv'))
  me.events.length = 0
  await call('plugins:call', one.token, 'settings.set', [{ backs: [1] }, null, 'project:乙.csv'])
  assert.deepEqual(me.events.map((e) => e.slice(1, 3)), [[two.token, 'settings']])
  assert.deepEqual((await call('plugins:call', two.token, 'settings.get', [])).value, { backs: [1] })
  assert.equal(await call('plugins:call', one.token, 'settings.get', []), null)
  for (const path of ['乙.csv', 'project:../x.csv', 'project:没有.csv', 'project:.canvas/x']) await assert.rejects(call('plugins:call', one.token, 'settings.set', [{}, null, path]), undefined, path)
  // Without that permission a plugin only has the settings of its own file.
  const plain: PluginPage = await call('plugins:open', 'builtin:subtitles', 'main', join(root, 'a.srt'))
  await call('plugins:call', plain.token, 'settings.set', [{ size: 1 }, null])
  await assert.rejects(call('plugins:call', plain.token, 'settings.get', ['project:乙.csv']), /没有访问整个项目/)
})

test('git gets the settings of plugins and nothing else from the hidden folder', async t => {
  const { root, put, call } = await setup(t), { execFileSync } = await import('node:child_process'), { projectDir } = await import('../src/main/projectStorage.ts')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.excludesFile=/dev/null', '-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8' })
  const seen = () => git('ls-files', '--others', '--exclude-standard').split('\n').filter((n) => n.includes('.canvas')).sort()
  git('init', '-q')
  await put(root, { '表.csv': 'a\n1\n', '片/表.csv': 'a\n1\n' })
  const save = async (path: string) => { const page: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, path)); await call('plugins:call', page.token, 'settings.set', [{ list: [1] }]) }
  // A new project: conversations first or settings first, the result is the same.
  await fs.writeFile(join(await projectDir(root, 'sessions', true), 'talk.json'), 'private')
  await save('表.csv'); await save('片/表.csv')
  await fs.writeFile(join(await projectDir(root, 'changesets', true), 'c.json'), 'private')
  assert.deepEqual(seen(), ['.canvas/.gitignore', '.canvas/plugins/table/表.csv.json', '片/.canvas/plugins/table/表.csv.json'])
  // A project from before: upgraded when settings are saved, unless someone wrote their own rule.
  await fs.writeFile(join(root, '.canvas', '.gitignore'), '*\n')
  assert.deepEqual(seen(), ['片/.canvas/plugins/table/表.csv.json'])
  await save('表.csv')
  assert.deepEqual(seen(), ['.canvas/.gitignore', '.canvas/plugins/table/表.csv.json', '片/.canvas/plugins/table/表.csv.json'])
  await fs.writeFile(join(root, '.canvas', '.gitignore'), '*\n# keep private\n')
  await save('表.csv')
  assert.equal(await fs.readFile(join(root, '.canvas', '.gitignore'), 'utf8'), '*\n# keep private\n')
})

test('a plugin can offer presets without any page, and a broken one is explained', async t => {
  const { root, put, call, service } = await setup(t)
  const preset = { name: '广告', when: [['脚本']], video: { prompt: ['脚本'] } }
  await put(join(root, '.bohu', 'plugins', 'ad'), { 'plugin.json': JSON.stringify({ id: 'ad', name: '广告', version: '1.0.0', api: 1, presets: [{ for: 'table', file: 'a.json' }, { for: 'table', file: 'b.json' }] }), 'a.json': JSON.stringify(preset), 'b.json': JSON.stringify({ name: '坏的', image: { prompts: [] } }) })
  await put(root, { '表.csv': '脚本\nx\n' })
  const ad = (await call('plugins:list')).find((p: { id: string }) => p.id === 'ad')
  assert.deepEqual([ad.problems, ad.permissions, ad.state], [[], [], 'off'])
  const page: PluginPage = await call('plugins:open', 'builtin:table', 'main', join(root, '表.csv'))
  const list = () => call('plugins:call', page.token, 'presets.list', [])
  assert.deepEqual((await list()).map((p: { value: { name: string } }) => p.value.name), ['分镜预设'], 'nothing is offered before the user agrees')
  await call('plugins:enable', ad.key, true, [])
  const offered = await list()
  assert.deepEqual(offered[0].value, preset)
  assert.match(offered[1].problem, /b\.json：image/)
  assert.match((await service.check(ad.key)).problems.join(), /b\.json/)
})

test('an event that arrives before the page listens is kept for it', async () => {
  const { runInNewContext } = await import('node:vm'), { pageLibrary } = await import('../src/main/plugins/page.ts')
  const handlers = new Map<string, (event: unknown) => void>(), port: { onmessage?: (event: unknown) => void; postMessage(): void } = { postMessage() {} }, parent = { postMessage() {} }
  const window: Record<string, any> = {}
  runInNewContext(pageLibrary, { window, parent, location: { href: 'cfb://plugin-x/ui/index.html', search: '' }, document: { documentElement: { dataset: {}, style: { setProperty() {} }, prepend() {} }, createElement: () => ({}) }, addEventListener: (name: string, f: (event: unknown) => void) => handlers.set(name, f), URL, URLSearchParams, queueMicrotask, console: { error() {} } })
  handlers.get('message')!({ source: parent, data: { bohu: 'connect', context: {} }, ports: [port] })
  port.onmessage!({ data: { event: 'focus', value: 1 } })
  port.onmessage!({ data: { event: 'focus', value: 2 } })
  const seen: number[] = []
  window.bohu.on('focus', (value: number) => seen.push(value))
  await Promise.resolve()
  port.onmessage!({ data: { event: 'focus', value: 3 } })
  assert.deepEqual(seen, [2, 3], 'the latest early one, once, then the rest')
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

test('large files arrive in pieces and appear only when complete', async t => {
  const { root, call, service, sent } = await setup(t)
  const dir = join(root, '片.cut')
  await fs.mkdir(dir)
  const page: PluginPage = await call('plugins:open', 'builtin:cut', 'main', dir)
  const send = (path: string, query: Record<string, unknown>, body: string) => { const rest = page.token + '/' + path; return service.serve(new Request('cfb://plugin/' + rest + '?' + new URLSearchParams(query as any), { method: 'POST', body }), rest) }
  const id = randomUUID()
  assert.equal((await send('file/成片/a.mp4', { id, at: 0, total: 6 }, 'abc')).status, 204)
  assert.deepEqual((await fs.readdir(join(dir, '成片'))).filter((n) => !n.startsWith('.')), [])
  sent.length = 0
  assert.equal((await send('file/成片/a.mp4', { id, at: 3, total: 6 }, 'def')).status, 204)
  assert.deepEqual(await fs.readdir(join(dir, '成片')), ['a.mp4'])
  assert.equal(await fs.readFile(join(dir, '成片/a.mp4'), 'utf8'), 'abcdef')
  assert.ok(sent.some((s) => s[0] === 'fs:changed'))
  const refused = async (path: string, query: Record<string, unknown>, body = 'x') => assert.equal((await send(path, { id: randomUUID(), at: 0, total: 1, ...query }, body)).status >= 400, true, path + JSON.stringify(query))
  await refused('file/b', { at: 5, total: 9 })
  await refused('file/b', { id: '../x' })
  await refused('file/b', { total: 0 }, 'too long')
  for (const path of ['file/..%2f..%2fb', 'file/project:b', 'file/.hidden', 'ui/index.html']) await refused(path, {})
  assert.deepEqual((await fs.readdir(dir)).filter((n) => n !== '成片'), [], 'nothing is left of refused pieces')
  const file: PluginPage = await call('plugins:open', 'builtin:cut', 'main', dir), read = await call('plugins:call', file.token, 'project.find', [['a.mp4']])
  assert.deepEqual([read[0].path, read[0].size, typeof read[0].mtime], ['project:片.cut/成片/a.mp4', 6, 'number'])
})

test('only a plugin that comes with the application gets an origin, and only from an address of its own', async t => {
  const forgotten: string[] = [], { root, call, service, options, put } = await setup(t)
  const dir = join(root, '片.cut'), view = { id: 'main', title: '片', entry: 'index.html', folders: ['*.mine'], origin: true }
  await fs.mkdir(dir)
  const policy = async (page: PluginPage, base = page.base) => { const path = 'ui/' + page.page, shared = base.includes(page.token + '/') ? '' : page.token + '/'; return (await service.serve(new Request(base + shared + path), page.token + '/' + path)).headers.get('Content-Security-Policy')! }
  const plain: PluginPage = await call('plugins:open', 'builtin:cut', 'main', dir)
  assert.equal(plain.origin, undefined)
  assert.doesNotMatch(await policy(plain), /allow-same-origin/)
  options.origins = (token) => 'cfb://plugin-' + token + '/'
  options.forget = (token) => { forgotten.push(token) }
  const page: PluginPage = await call('plugins:open', 'builtin:cut', 'main', dir)
  assert.deepEqual([page.origin, page.base], [true, 'cfb://plugin-' + page.token + '/'])
  assert.match(await policy(page), /sandbox allow-scripts allow-forms allow-pointer-lock allow-same-origin/)
  assert.doesNotMatch(await policy(page), /https:/)
  assert.doesNotMatch(await policy(page, 'cfb://plugin/'), /allow-same-origin/, 'not under the address other pages use')
  await call('plugins:close', page.token)
  assert.deepEqual(forgotten, [page.token])
  await put(join(root, '.bohu/plugins/mine'), { 'plugin.json': JSON.stringify({ id: 'mine', name: '我的', version: '0.1.0', api: 1, views: [view] }), 'index.html': '' })
  const key = (await call('plugins:list')).find((p: any) => p.id === 'mine').key
  await call('plugins:enable', key, true, [])
  await fs.mkdir(join(root, 'a.mine'))
  const theirs: PluginPage = await call('plugins:open', key, 'main', join(root, 'a.mine'))
  assert.equal(theirs.origin, undefined)
  assert.doesNotMatch(await policy(theirs), /allow-same-origin/)
})

test('a web page of the project can read files or use the network, never both', async t => {
  const { root, call, service, put } = await setup(t)
  await put(root, { '网页/index.html': '<link rel=stylesheet href="../样式.css">你好', '样式.css': 'body{}', '.git/config': 'x' })
  await fs.writeFile(join(root, '旧.htm'), Buffer.from([0x3c, 0x70, 0x3e, 0xc4, 0xe3, 0xba, 0xc3]))
  const page: PluginPage = await call('plugins:open', 'builtin:webpage', 'main', join(root, '网页', 'index.html'))
  const get = (path: string, init?: RequestInit) => service.serve(new Request('cfb://plugin/' + page.token + '/' + path, init), page.token + '/' + path)
  const here = 'cfb://plugin/' + page.token + '/', rule = (r: Response, name: string) => r.headers.get('Content-Security-Policy')!.split('; ').find((d) => d.startsWith(name + ' '))!
  const quiet = await get('site/' + encodeURIComponent('网页') + '/index.html')
  assert.equal(quiet.headers.get('Content-Type'), 'text/html; charset=utf-8')
  assert.equal(quiet.headers.get('Access-Control-Allow-Origin'), '*')
  assert.equal(rule(quiet, 'connect-src'), `connect-src ${here}site/ blob: data:`)
  assert.doesNotMatch(quiet.headers.get('Content-Security-Policy')!, /https:|allow-same-origin|allow-top/)
  assert.equal((await get('site/' + encodeURIComponent('样式.css'))).status, 200, 'a file above the page')
  const loud = await get('web/' + encodeURIComponent('网页') + '/index.html')
  assert.equal(loud.headers.get('Access-Control-Allow-Origin'), null, 'its scripts cannot read local files')
  assert.equal(rule(loud, 'connect-src'), 'connect-src https: wss: blob: data:')
  assert.match(rule(loud, 'script-src'), / https:$/)
  assert.match((await get('site/' + encodeURIComponent('旧.htm'))).headers.get('Content-Type')!, /gb18030/)
  for (const path of ['site/..%2fx', 'site/.git/config', 'site/', 'web/%2e%2e/x']) assert.notEqual((await get(path)).status, 200, path)
  assert.equal((await get('site/' + encodeURIComponent('样式.css'), { method: 'POST', body: 'x' })).status >= 400, true)
  assert.equal(await fs.readFile(join(root, '样式.css'), 'utf8'), 'body{}')
})

test('a conversation learns how a plugin works only when it asks, and works on the page the user sees', async t => {
  const { root, call, service, sent, me } = await setup(t)
  await fs.mkdir(join(root, '第一集'))
  const stop = new AbortController(), tools = service.agentTool(join(root, '第一集'), stop.signal)
  assert.deepEqual(Object.keys(tools), ['plugin_use'])
  const { description, call: use } = tools.plugin_use
  assert.match(description, /\n- cut: 剪辑/)
  assert.ok(description.length < 400, 'one line for each plugin, not its guide')
  assert.match((await use({ plugin: 'cut' })).text, /"op": "append"/)
  await assert.rejects(use({ plugin: 'cut', path: '../../x.cut', method: 'describe' }), /当前项目内/)
  await assert.rejects(use({ plugin: 'cut', path: 'a.txt', method: 'describe' }), /不能打开/)
  await assert.rejects(use({ plugin: 'table' }))
  // The window opens the item, the page says it is ready and answers.
  const asked = use({ plugin: 'cut', path: '新片.cut', method: 'edit', input: { steps: [1] } })
  const until = async (find: () => any) => { for (let n = 0; n < 100; n++) { const value = find(); if (value) return value; await wait(20) } throw Error('nothing came') }
  const [, entry] = await until(() => sent.find((s) => s[0] === 'plugins:show'))
  assert.equal(entry.path, join(root, '第一集', '新片.cut'))
  const page: PluginPage = await call('plugins:open', 'builtin:cut', 'main', entry.path)
  await call('plugins:call', page.token, 'agent.ready', [])
  const [, , , request] = await until(() => me.events.find((g) => g[2] === 'agent'))
  assert.deepEqual([request.method, request.input, request.cwd], ['edit', { steps: [1] }, '第一集'])
  await call('plugins:call', page.token, 'agent.answer', [request.id, { value: { applied: 1 } }])
  assert.deepEqual(await asked, { success: true, text: '{"applied":1}' })
  const again = use({ plugin: 'cut', path: '新片.cut', method: 'edit' })
  const next = await until(() => me.events.filter((g) => g[2] === 'agent')[1])
  await call('plugins:call', page.token, 'agent.answer', [next[3].id, { error: '第 1 步失败' }])
  await assert.rejects(again, /第 1 步失败/)
  const last = use({ plugin: 'cut', path: '新片.cut', method: 'describe' })
  await until(() => me.events.filter((g) => g[2] === 'agent')[2])
  await call('plugins:close', page.token)
  await assert.rejects(last, /页面已关闭/)
  await call('plugins:enable', 'builtin:cut', false)
  assert.deepEqual(service.agentTool(root, stop.signal), {}, 'nothing at all without such a plugin')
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
