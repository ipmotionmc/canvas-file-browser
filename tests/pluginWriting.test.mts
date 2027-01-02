import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { guestChannels, phoneChannels } from '../src/core/phone.ts'
import { lintManifest, onlyAdds, type PluginExtension, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { PluginService } from '../src/main/plugins/service.ts'

const grid = { id: 'grid', name: '表格', version: '1.0.0', api: 1, app: { entry: 'index.html' }, points: [
  { id: 'field', version: 1, title: '字段', data: 'field.json', pages: true, gives: '读写那一格', docs: 'field.md', kit: 'kit' }, { id: 'preset', version: 1, title: '预设' }] }
const files = {
  'index.html': '', 'field.json': JSON.stringify({ type: 'object', required: ['type'], properties: { type: { type: 'string' } } }), 'field.md': '# 怎么写一种字段', 'kit/try.html': 'try',
  'kit/starter/plugin.json': JSON.stringify({ look: { color: '#4a7bd0' }, extends: [{ point: 'grid/field', version: 1, id: 'field', title: '{{name}}', data: { type: '{{id}}' }, pages: { editor: 'ui/index.html' } }] }), 'kit/starter/ui/index.html': '<p>starter',
}
async function setup(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-writing-'))), userData = join(dir, 'data'), heard: unknown[][] = []
  const put = async (id: string, all: Record<string, string>) => { for (const [name, text] of Object.entries(all)) { const to = join(userData, 'plugins', id, name); await fs.mkdir(dirname(to), { recursive: true }); await fs.writeFile(to, text) } }
  await put('grid', { ...files, 'plugin.json': JSON.stringify(grid) })
  await put('board', { 'index.html': '', 'plugin.json': JSON.stringify({ id: 'board', name: '画板', version: '1.0.0', api: 1, extends: [{ point: 'grid/field', version: 1, id: 'board', data: { type: 'board' }, pages: { editor: 'index.html' } }] }) })
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), me: Caller = { id: '1', send() {}, onClose() {} }
  const service = new PluginService({ userData, pages: (token) => 'cfb://plugin-' + token + '/', root: () => null, broadcast: (...args) => { heard.push(args); /* The window tries a page and tells how it went. */ if (args[0] === 'plugins:check') void call('plugins:checked', args[1], { errors: [], text: (args[2] as PluginPage).page, ready: true }) } })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
  const agree = async (id: string) => { const p = (await call('plugins:list') as PluginInfo[]).find((p) => p.id === id)!; await call('plugins:enable', p.key, true, p.permissions, { opens: p.opens }) }
  return { service, call, agree, heard, place: join(dir, 'sources') }
}

test('a kit has to be there, with something to read', () => {
  const lint = (point: object, has = (path: string) => path in files) => lintManifest({ ...grid, points: [{ ...grid.points[0], ...point }] }, has).problems.join()
  assert.equal(lint({}), '')
  assert.match(lint({ kit: 'other' }), /找不到 other\/starter\/plugin\.json[\s\S]*找不到 other\/try\.html/)
  assert.match(lint({ docs: undefined }), /需要写 docs/)
  const adds = (more: object) => onlyAdds(lintManifest({ id: 'a1', name: 'a', version: '1.0.0', api: 1, extends: [{ point: 'grid/field', version: 1, id: 'one' }], ...more }, () => true).manifest)
  assert.deepEqual([adds({}), adds({ app: { entry: 'index.html' } }), onlyAdds(lintManifest(grid, () => true).manifest)], [true, false, false])
  for (const channels of [phoneChannels, guestChannels]) for (const name of ['plugins:writable', 'plugins:develop']) assert.ok(!channels.has(name))
})

test('a new extension begins as the small example of the plugin it is for, and is agreed to for that alone', async t => {
  const { call, agree, place, service } = await setup(t)
  assert.deepEqual(await call('plugins:writable'), [])
  await assert.rejects(call('plugins:develop', '评分', 'rating', place, 'grid/field'), /请先安装并启用/)
  assert.ok(!('extends' in (service.offerTool().plugin_new.schema as any).shape))
  await agree('grid'); await agree('board')
  assert.deepEqual(await call('plugins:writable'), [{ point: 'grid/field', plugin: 'user:grid', name: '表格', title: '字段', gives: '读写那一格' }])
  await assert.rejects(call('plugins:develop', '评分', 'rating', place, 'grid/preset'), /没有可以写的扩展点/)
  await assert.rejects(call('plugins:develop', '评分', 'rating', undefined, 'grid/field'), /选择源码目录/)
  const { key, dir } = await call('plugins:develop', '评"分', 'rating', place, 'grid/field')
  const made = JSON.parse(await fs.readFile(join(dir, 'plugin/plugin.json'), 'utf8'))
  assert.deepEqual([made.id, made.name, made.extends[0].title, made.extends[0].data], ['rating', '评"分', '评"分', { type: 'rating' }])
  assert.equal(await fs.readFile(join(dir, 'plugin/ui/index.html'), 'utf8'), '<p>starter')
  const state = async () => (await call('plugins:list') as PluginInfo[]).find((p) => p.key === key)!.state
  assert.equal(await state(), 'on')
  // The agent is told about that point, and not about pages of its own.
  const tools = service.bridge(dir)!
  assert.match(tools.instructions, /怎么写一种字段/); assert.match(tools.instructions, /plugin\/ui\/index\.html/); assert.doesNotMatch(tools.instructions, /独立界面/)
  assert.match((await tools.tools.plugin_guide.call({ topic: 'extends', plugin: 'grid' })).text, /怎么写一种字段/)
  assert.equal((await tools.tools.plugin_guide.call({ topic: 'extends', plugin: 'nobody' })).text.includes('没有安装'), true)
  // Something else to add to, or a right of its own, is asked about.
  await fs.writeFile(join(dir, 'plugin/plugin.json'), JSON.stringify({ ...made, extends: [...made.extends, { point: 'grid/preset', version: 1, id: 'more' }] }))
  assert.equal(await state(), 'changed')
})

test('the page to try it shows that one alone, and keeps what it does apart', async t => {
  const { call, agree, place, service } = await setup(t)
  await agree('grid'); await agree('board')
  const { key, dir } = await call('plugins:develop', '评分', 'rating', place, 'grid/field'), page: PluginPage = await call('plugins:openApp', key)
  assert.deepEqual([page.page, page.key, page.title], ['kit/try.html', 'user:grid', '评分'])
  const list = async (token: string): Promise<PluginExtension[]> => call('plugins:call', token, 'extensions.list', ['field'])
  assert.deepEqual((await list(page.token)).map((e) => [e.plugin.id, e.plugin.dev]), [['rating', true]])
  const real: PluginPage = await call('plugins:openApp', 'user:grid')
  assert.deepEqual((await list(real.token)).map((e) => e.plugin.id).sort(), ['board', 'rating'], 'in the real one it is there at once, beside the others')
  await call('plugins:call', page.token, 'storage.set', ['tried', 1])
  assert.equal(await call('plugins:call', real.token, 'storage.get', ['tried']), null)
  const inner = await call('plugins:call', page.token, 'extensions.open', [(await list(page.token))[0].key, 'editor'])
  assert.ok(service.isOpen(inner.id))
  await call('plugins:close', page.token)
  assert.ok(!service.isOpen(inner.id))
  // Installed as it is now, it is finished, until its source changes again.
  await call('plugins:install', key)
  const dev = async () => (await list(real.token)).find((e) => e.plugin.id === 'rating')!.plugin.dev
  assert.equal(await dev(), undefined)
  await fs.writeFile(join(dir, 'plugin/ui/index.html'), '<p>changed'); await call('plugins:list')
  assert.equal(await dev(), true)
  // One that is installed has nothing to show by itself.
  await assert.rejects(call('plugins:openApp', 'user:board'), /./)
  // What is wrong is said by the check, also without a window.
  const result = await service.check(key)
  assert.deepEqual(result.problems, [])
  assert.match(result.notes.join(), /kit\/try\.html#check/)
  await call('plugins:enable', 'user:grid', false)
  assert.match((await service.check(key)).problems.join(), /「表格」停用着/)
  await assert.rejects(call('plugins:openApp', key), /在它扩展的插件里使用/)
})

test('an ordinary conversation can offer to write one', async t => {
  const { agree, heard, service } = await setup(t)
  await agree('grid')
  const { plugin_new } = service.offerTool()
  assert.deepEqual((plugin_new.schema as any).shape.extends.unwrap().options, ['grid/field'])
  await plugin_new.call({ name: '评分', wish: '星星', extends: 'grid/field' })
  assert.deepEqual(heard.filter(([name]) => name === 'plugins:offer').at(-1)?.[1], { name: '评分', wish: '星星', extends: 'grid/field' })
})
