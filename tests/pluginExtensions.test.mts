import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { guestChannels, phoneChannels } from '../src/core/phone.ts'
import { lintManifest, pointsOf, type ExtensionState, type PluginExtension, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import { dataProblem, formatProblem } from '../src/core/dataFormat.ts'
import type { Caller } from '../src/main/host.ts'
import { PluginService } from '../src/main/plugins/service.ts'

const table = { id: 'grid', name: '表格', version: '1.0.0', api: 1, app: { entry: 'index.html' }, points: [{ id: 'field', version: 2, title: '字段', data: 'field.json', pages: true, gives: '读写用到它的那一格' }, { id: 'preset', version: 1, title: '预设' }] }
const add = (more: object = {}) => ({ point: 'grid/field', version: 2, id: 'board', title: '画板', data: { type: 'board', base: 'text' }, pages: { editor: 'index.html#/field' }, ...more })
const board = { id: 'board', name: '画板', version: '0.1.0', api: 1, extends: [add()] }
const format = { type: 'object', required: ['type', 'base'], properties: { type: { type: 'string', maxLength: 20 }, base: { enum: ['text', 'number'] } } }

async function setup(t: TestContext, plugins: any[]) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-extensions-'))), userData = join(dir, 'data'), heard: unknown[][] = []
  const write = async (manifest: any) => {
    const place = join(userData, 'plugins', manifest.id)
    await fs.mkdir(place, { recursive: true })
    for (const [name, text] of Object.entries({ 'index.html': '<script src="bohu.js"></script>', 'own.txt': 'own of ' + manifest.id, 'field.json': JSON.stringify(format), 'bad.json': 'not a format', 'main.mjs': 'export default { methods: { hi: async () => "hi" } }', 'plugin.json': JSON.stringify(manifest) })) await fs.writeFile(join(place, name), text)
  }
  for (const plugin of plugins) await write(plugin)
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), me: Caller = { id: '1', send: (...args) => { heard.push(args) }, onClose() {} }, other: Caller = { id: '2', send() {}, onClose() {} }
  const service = new PluginService({ userData, pages: (token) => 'cfb://plugin-' + token + '/', root: () => null, broadcast() {} })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const ask = (caller: Caller) => (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(caller, ...args)), call = ask(me)
  const agree = async () => { for (const p of await call('plugins:list') as PluginInfo[]) if (p.state !== 'invalid') await call('plugins:enable', p.key, true, p.permissions, { opens: p.opens }) }
  const get = (address: string, headers = {}) => { const url = address.startsWith('cfb://plugin-') ? address.slice('cfb://plugin-'.length) : address.replace(/^.*\/plugin\//, ''); return service.serve(new Request(address, { headers }), url) }
  /** What the library of a page was told. */
  const told = async (address: string, name: string) => JSON.parse(new RegExp(name + ' = (".*?")').exec(await (await get(address + 'ui/bohu.js')).text())![1]) as string
  await agree()
  return { service, call, ask, other, agree, write, get, told, heard, userData }
}

test('extension points and extensions are declared, and extending others is a permission of its own', () => {
  const has = (path: string) => !path.startsWith('missing'), lint = (m: object) => lintManifest(m, has).problems.join()
  assert.equal(lint(table), '')
  assert.equal(lint(board), '', 'it needs no page of its own')
  assert.deepEqual(pointsOf(lintManifest(board, has).manifest), ['extends'])
  assert.match(lint({ ...table, points: [table.points[1], table.points[1]] }), /points：编号重复/)
  assert.match(lint({ ...table, points: [{ ...table.points[0], gives: undefined }] }), /需要写 gives/)
  assert.match(lint({ ...table, points: [{ ...table.points[0], data: 'missing.json' }] }), /找不到 missing\.json/)
  assert.match(lint({ ...board, extends: [add(), add()] }), /编号重复/)
  assert.match(lint({ ...board, extends: [add({ point: 'board/field' })] }), /不能扩展自己/)
  assert.match(lint({ ...board, extends: [add({ point: 'field' })] }), /插件编号\/扩展点编号/)
  assert.match(lint({ ...board, extends: [add({ pages: { editor: 'missing.html#/a' } })] }), /找不到 missing\.html/)
  assert.match(lint({ ...board, extends: [add({ data: { a: 'x'.repeat(70_000) } })] }), /64 KB/)
  for (const channels of [phoneChannels, guestChannels]) assert.ok(channels.has('plugins:inside'))
})

test('a plugin finds what others add, and bad additions are left out one by one', async t => {
  const { call, heard, write } = await setup(t, [table, { ...board, extends: [add(), add({ id: 'odd', data: { type: 'odd', base: 'video' } }), add({ id: 'old', version: 1 }), add({ id: 'preset', point: 'grid/preset', version: 1, pages: undefined }), add({ id: 'paged', point: 'grid/preset', version: 1 })] }, { ...board, id: 'lost', name: '别处', extends: [add({ point: 'nobody/field' })] }])
  const page: PluginPage = await call('plugins:openApp', 'user:grid'), list = (point = 'field'): Promise<PluginExtension[]> => call('plugins:call', page.token, 'extensions.list', [point])
  assert.deepEqual(await list(), [{ key: 'user:board field board', plugin: { id: 'board', name: '画板', version: '0.1.0', official: false }, id: 'board', version: 2, title: '画板', data: { type: 'board', base: 'text' }, pages: ['editor'] }])
  assert.deepEqual((await list('preset')).map((e) => e.id), ['preset'])
  await assert.rejects(list('nothing'), /points/)
  const states: ExtensionState[] = await call('plugins:extensions', 'user:board')
  assert.deepEqual(states.map((s) => [s.id, s.state]), [['board', 'on'], ['odd', 'invalid'], ['old', 'version'], ['preset', 'on'], ['paged', 'invalid']])
  assert.match(states[1].problem!, /^data\.base：/)
  assert.deepEqual(states[0].to, { id: 'grid', name: '表格', point: '字段', gives: '读写用到它的那一格' })
  assert.deepEqual((await call('plugins:extensions', 'user:lost') as ExtensionState[]).map((s) => [s.state, s.to.name]), [['missing', 'nobody']])
  assert.equal((await call('plugins:extensions', 'user:grid') as ExtensionState[]).length, 5, 'the same from the other side')
  // It is told, and there is nothing to clean up.
  heard.length = 0
  await call('plugins:permit', 'user:board', 'extends', false)
  assert.ok(heard.some(([, token, name]) => token === page.token && name === 'extensions'))
  assert.deepEqual(await list(), [])
  await call('plugins:permit', 'user:board', 'extends', true)
  assert.equal((await list()).length, 1)
  await call('plugins:enable', 'user:grid', false)
  assert.deepEqual((await call('plugins:extensions', 'user:board') as ExtensionState[])[0].state, 'off')
  // A plugin whose own description of the format is broken gets nothing, rather than everything.
  await write({ ...table, id: 'other', points: [{ ...table.points[0], data: 'bad.json' }] })
  await write({ ...board, id: 'more', extends: [add({ point: 'other/field' })] })
  for (const p of await call('plugins:list') as PluginInfo[]) if (['other', 'more'].includes(p.id)) await call('plugins:enable', p.key, true, p.permissions, { opens: p.opens })
  assert.equal((await call('plugins:extensions', 'user:more') as ExtensionState[])[0].state, 'invalid')
})

test('a page of an extension has an address inside the page around it, and rights of its own', async t => {
  const { service, call, ask, other, get, told } = await setup(t, [table, { ...board, main: 'main.mjs' }, { ...table, id: 'second', name: '另一个' }])
  const page: PluginPage = await call('plugins:openApp', 'user:grid'), open = (name = 'editor', key = 'user:board field board', at = page.token): Promise<{ id: string; page: string }> => call('plugins:call', at, 'extensions.open', [key, name])
  const inner = await open(), again = await open(), frames = await told(page.base, 'frames'), at = frames + inner.id + '/'
  assert.equal(inner.page, 'index.html#/field')
  assert.ok(!frames.includes(page.token), 'the extension does not learn the address around it')
  const policy = (await get(page.base + 'ui/index.html')).headers.get('Content-Security-Policy')!, own = (await get(at + 'ui/index.html')).headers
  assert.ok(policy.includes(`frame-src ${page.base} ${frames};`))
  assert.ok(!own.get('Content-Security-Policy')!.includes(frames + ' '))
  assert.equal(own.get('Referrer-Policy'), 'no-referrer')
  assert.equal(await (await get(at + 'ui/own.txt')).text(), 'own of board')
  // Only there: not by itself, not under another page, and the one around it is not in there either.
  const second: PluginPage = await call('plugins:openApp', 'user:second'), foreign = await told(second.base, 'frames')
  for (const address of [`cfb://plugin-${inner.id}/`, foreign + inner.id + '/', frames + page.token + '/', frames + frames.slice(13)]) assert.equal((await get(address + 'ui/own.txt')).status, 404, address)
  // Who it is hangs on a secret that the page around it cannot read.
  assert.equal(await told(page.base, 'secret'), '')
  assert.equal((await get(at + 'ui/bohu.js', { 'sec-fetch-dest': 'empty' })).status, 403)
  const secret = await told(at, 'secret'), me: PluginPage = await call('plugins:inside', page.token, secret)
  // Its files are behind the secret as well, so knowing where it is shown is not enough.
  await call('plugins:call', inner.id, 'files.write', ['private.txt', 'mine'])
  assert.equal((await get(at + 'file/private.txt')).status, 404)
  const kept = frames + secret + '/'
  assert.equal(await (await get(kept + 'file/private.txt')).text(), 'mine')
  assert.equal((await get(kept + 'ui/own.txt')).status, 404)
  assert.ok(own.get('Content-Security-Policy')!.includes(`connect-src ${at} ${kept} `))
  assert.deepEqual([me.token, me.key, me.inside, me.app], [inner.id, 'user:board', true, true])
  await assert.rejects(call('plugins:inside', second.token, secret), /失效/)
  await assert.rejects(call('plugins:inside', page.token, inner.id), /失效/)
  await assert.rejects(ask(other)('plugins:inside', page.token, secret), /失效/)
  // Its own data and program, and nothing of the window or of the plugin around it.
  await call('plugins:call', inner.id, 'storage.set', ['a', 1])
  assert.equal(await call('plugins:call', again.id, 'storage.get', ['a']), 1)
  assert.equal(await call('plugins:call', page.token, 'storage.get', ['a']), null)
  assert.equal(await call('plugins:call', inner.id, 'backend.call', ['hi']), 'hi')
  for (const method of ['extensions.list', 'extensions.open', 'notify.show', 'plugins.use']) await assert.rejects(call('plugins:call', inner.id, method, ['field', 'editor']), Error, method)
  await assert.rejects(open('nothing'), /没有界面/)
  await assert.rejects(open('editor', 'user:board field none'), /停用或卸载/)
  await assert.rejects(open('editor', 'user:board preset board'), /带界面/)
  // Closed one by one by the page that opened it, and all of them with that page.
  await call('plugins:call', second.token, 'extensions.close', [inner.id])
  assert.equal((await get(at + 'ui/own.txt')).status, 200)
  await call('plugins:call', page.token, 'extensions.close', [inner.id])
  assert.equal((await get(at + 'ui/own.txt')).status, 404)
  assert.equal((await get(frames + again.id + '/ui/own.txt')).status, 200)
  assert.ok(service.isOpen(frames.slice(13, -1)))
  await call('plugins:close', page.token)
  assert.equal((await get(frames + again.id + '/ui/own.txt')).status, 404)
  assert.ok(!service.isOpen(frames.slice(13, -1)))
})

test('the window gets a page of an extension with its address, and only for the page that has the point', async t => {
  const { call, ask, other, get, told } = await setup(t, [table, board, { ...table, id: 'second', name: '另一个' }])
  const page: PluginPage = await call('plugins:openApp', 'user:grid'), frames = await told(page.base, 'frames'), over: PluginPage = await call('plugins:dialog', page.token, 'user:board field board', 'editor')
  assert.equal(over.base, frames + over.token + '/')
  assert.deepEqual([over.page, over.inside, over.origin], ['index.html#/field', true, undefined])
  assert.equal(await (await get(over.base + 'ui/own.txt')).text(), 'own of board')
  // The same rights as inside the page, and it goes the same way.
  assert.equal((await call('plugins:inside', page.token, await told(over.base, 'secret'))).token, over.token)
  await assert.rejects(ask(other)('plugins:dialog', page.token, 'user:board field board', 'editor'), /失效/)
  await assert.rejects(call('plugins:dialog', over.token, 'user:board field board', 'editor'), /带界面/)
  await assert.rejects(call('plugins:dialog', page.token, 'user:board field board', 'nothing'), /没有界面/)
  await assert.rejects(call('plugins:call', page.token, 'extensions.dialog', ['user:board field board', 'editor', { title: '画板' }]), /没有这个接口/, 'the window answers this one')
  await call('plugins:close', page.token)
  assert.equal((await get(over.base + 'ui/own.txt')).status, 404)
})

test('switching an extension off ends its pages, and too many at once are refused', async t => {
  const { call, get, told } = await setup(t, [table, board])
  const page: PluginPage = await call('plugins:openApp', 'user:grid'), open = () => call('plugins:call', page.token, 'extensions.open', ['user:board field board', 'editor'])
  const asked = await Promise.allSettled(Array.from({ length: 60 }, open)), all = asked.flatMap((a) => a.status === 'fulfilled' ? [a.value] : []), frames = await told(page.base, 'frames')
  assert.equal(all.length, 24)
  await assert.rejects(open(), /太多/)
  await call('plugins:enable', 'user:board', false)
  assert.equal((await get(frames + all[0].id + '/ui/own.txt')).status, 404)
  assert.equal((await get(page.base + 'ui/own.txt')).status, 200, 'the page around them stays')
  await assert.rejects(open(), /停用或卸载/)
})

test('a plugin that may use the network shows no websites beside extensions, and a colleague gets no private data', async t => {
  const { call, ask, get, told } = await setup(t, [{ ...table, permissions: ['network'] }, board, { ...board, id: 'diary', name: '日记', app: { entry: 'index.html' } }])
  const page: PluginPage = await call('plugins:openApp', 'user:grid'), policy = (await get(page.base + 'ui/index.html')).headers.get('Content-Security-Policy')!
  assert.match(policy, /connect-src [^;]* https:/)
  assert.doesNotMatch(/frame-src ([^;]*)/.exec(policy)![1], /https:/)
  assert.equal(page.online, true)
  const names = async (c: ReturnType<typeof ask>, p: PluginPage) => (await c('plugins:call', p.token, 'extensions.list', ['field'])).map((e: PluginExtension) => e.plugin.id)
  assert.deepEqual(await names(call, page), ['board', 'diary'])
  const guest = ask({ id: '9', guest: { id: 'g', name: '小王' }, send() {}, onClose() {} } as Caller), there: PluginPage = await guest('plugins:openApp', 'user:grid')
  assert.deepEqual(await names(guest, there), ['board'])
  await assert.rejects(guest('plugins:call', there.token, 'extensions.open', ['user:diary field board', 'editor']), /停用或卸载/)
  assert.ok(await told(there.base, 'frames'))
})

test('a new target asks again', async t => {
  const { call, write, agree } = await setup(t, [table, board]), find = async (): Promise<PluginInfo> => (await call('plugins:list')).find((p: PluginInfo) => p.id === 'board')
  assert.equal((await find()).state, 'on')
  // As it is for one that is written here, where changed code alone does not ask.
  await call('plugins:enable', 'user:board', false); await agree()
  await write({ ...board, extends: [add(), add({ point: 'other/field' })] })
  assert.equal((await find()).state, 'changed')
})

test('a format is only what can be checked quickly, and says where something does not fit', () => {
  assert.equal(formatProblem(format), undefined)
  for (const [bad, why] of [[{ type: 'string', pattern: '(a+)+$' }, /不支持 pattern/], [{ $ref: '#' }, /不支持 \$ref/], [{ properties: { a: { if: {} } } }, /a：不支持 if/], [{ type: 'text' }, /type 的写法不对/], ['x', /对象/]] as const) assert.match(formatProblem(bad)!, why)
  let deep: any = {}; for (let n = 0; n < 20; n++) deep = { properties: { a: deep } }
  assert.match(formatProblem(deep)!, /嵌套太深/)
  const check = (f: any, v: unknown) => dataProblem(f, v)
  assert.equal(check(format, { type: 'x', base: 'text', more: 1 }), undefined)
  assert.equal(check({ required: ['name'] }, {}), 'data.name：没有填写')
  assert.equal(check({ properties: { list: { type: 'array', maxItems: 2, items: { type: 'integer', minimum: 1 } } } }, { list: [1, 0] }), 'data.list.1：超出范围')
  assert.equal(check({ additionalProperties: false, properties: { a: {} } }, { b: 1 }), 'data.b：不认识')
  assert.equal(check({ additionalProperties: { type: 'string' } }, { b: 1 }), 'data.b：需要是文字')
  assert.equal(check({ anyOf: [{ type: 'string' }, { type: 'object' }] }, {}), undefined)
  assert.equal(check({ anyOf: [{ type: 'string' }, { type: 'number' }] }, {}), 'data：需要是文字')
  assert.equal(check({ const: 'text' }, 'x'), 'data：只能是 "text"')
})
