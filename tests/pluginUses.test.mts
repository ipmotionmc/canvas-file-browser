import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { guestChannels, phoneChannels } from '../src/core/phone.ts'
import { lintManifest, pointsOf, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { phoneDevices } from '../src/main/phone/devices.ts'
import { phoneAccess } from '../src/main/phone/service.ts'
import type { PhoneStatus } from '../src/core/phone.ts'
import { guestName, phoneGuests } from '../src/main/phone/guests.ts'
import { phoneServer } from '../src/main/phone/server.ts'
import { PluginService } from '../src/main/plugins/service.ts'

// The program of the lender is a script with a shebang line, which Windows cannot start.
const unix = { skip: process.platform === 'win32' }
const ledger = join(import.meta.dirname, 'fixtures/ledger'), lender = JSON.parse(await fs.readFile(join(ledger, 'plugin.json'), 'utf8'))
const until = async <T,>(find: () => T | Promise<T>, what = 'nothing came', ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { const value = await find(); if (value) return value } throw Error(what) }
const crm = { id: 'crm', name: '客户', version: '0.1.0', api: 1, app: { entry: 'index.html' }, uses: ['ledger'] }

async function setup(t: TestContext, { provides = true } = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-uses-'))), userData = join(dir, 'data'), sent: unknown[][] = [], used: string[] = []
  const plugin = async (manifest: any, from?: string) => {
    const place = join(userData, 'plugins', manifest.id)
    if (from) await fs.cp(from, place, { recursive: true }); else { await fs.mkdir(place, { recursive: true }); await fs.writeFile(join(place, 'index.html'), '<script src="bohu.js"></script>') }
    await fs.writeFile(join(place, 'plugin.json'), JSON.stringify(manifest))
  }
  await plugin({ ...lender, ...(provides && { provides: { about: '记账', docs: 'api.md' } }) }, ledger)
  await fs.writeFile(join(userData, 'plugins/ledger/api.md'), '# 接口')
  await plugin(crm); await plugin({ ...crm, id: 'other', name: '别的', uses: undefined })
  const project = async (name: string, by = 'ledger') => { const at = join(dir, name); await fs.mkdir(join(at, '.bohu'), { recursive: true }); await fs.writeFile(join(at, '.bohu/project.json'), JSON.stringify({ version: 1, plugin: by, kind: 'book', file: '账.ledger' })); return at }
  const a = await project('甲 账'), b = await project('乙账'), wrong = await project('别家', 'someone')
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), me: Caller = { id: '1', send() {}, onClose() {} }
  let root: string | null = null, lan: ReturnType<typeof phoneServer> | undefined
  const service = new PluginService({ userData, pages: (token) => 'cfb://plugin-' + token + '/', root: () => root, broadcast: (...args) => { sent.push(args); lan?.broadcast(...args) }, owner: () => '主人', used: (path) => { used.push(path) } })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await lan?.close(); await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
  const agree = async () => { for (const p of await call('plugins:list') as PluginInfo[]) await call('plugins:enable', p.key, true, p.permissions, { opens: p.opens }) }
  const text = async (page: PluginPage, path: string, base = 'cfb://plugin-' + page.token) => service.serve(new Request(base + '/ui/' + path), page.token + '/ui/' + path)
  /** Where the page finds other plugins, read from the library it is served. */
  const others = async (page: PluginPage) => JSON.parse(/others = (".*?")/.exec(await (await text(page, 'bohu.js')).text())![1]) as string
  /** The same server as in the client, on this computer alone. */
  const share = async () => {
    const guests = phoneGuests(userData), devices = phoneDevices(userData), state = { phones: false }
    lan = phoneServer({ devices, guests, phones: () => state.phones, shared: (keys) => service.shared(keys), platform: 'darwin', serve: (req, _, rest) => service.serve(req, rest), pluginOpen: (token) => service.isOpen(token), forward: service.forward,
      page: async (path) => ({ type: 'text/html', data: Buffer.from('page ' + path) }), knows: () => true, root: () => root, inside: async () => true, conversation: () => undefined, receive: async () => '', settle: async () => {}, opened() {}, changed() {} })
    for (const [name, handler] of handlers) lan.registry.handle(name, handler)
    lan.registry.handle('agent:snapshot', () => ({ sessions: ['secret'] })); lan.registry.handle('fs:list', () => ['secret'])
    const base = 'http://127.0.0.1:' + await lan.listen(0, '127.0.0.1'), post = (path: string, body: unknown, cookie = '', client = '') => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie, 'x-client': client }, body: JSON.stringify(body) })
    const join = async (code: string, name: string, n: number, before = '') => {
      const asked = await (await post('/api/join', { code, name }, before)).json(), number = guests.requests().find((r) => r.id === asked.id)?.number
      assert.equal(asked.number, number, 'both screens show the same')
      guests.answer(asked.id, true)
      const cookie = /^bohu_guest=[a-f0-9]{64}/.exec((await post('/api/join/' + asked.id, {})).headers.get('set-cookie')!)![0]
      const ask = async (channel: string, ...args: unknown[]) => { const r = await post('/api/call/' + encodeURIComponent(channel), args, cookie, String(n).repeat(36)); return { status: r.status, value: r.status === 204 ? undefined : await r.json() } }
      return { cookie, ask, get: (path: string) => fetch(base + path, { headers: { cookie } }) }
    }
    return { lan, guests, devices, state, base, post, join }
  }
  return { dir, a, b, wrong, service, call, agree, text, others, share, sent, used, userData, go: async (path: string | null) => { root = path; await service.openRoot(path!) } }
}
const who = async (address: string, init?: RequestInit) => (await fetch(address + 'who', init)).json()

test('what a plugin offers and uses is declared, and using others is a permission of its own', () => {
  const has = (path: string) => path !== 'missing.md', lint = (m: object) => lintManifest(m, has).problems.join()
  assert.equal(lint(crm), '')
  assert.deepEqual(pointsOf(lintManifest(crm, has).manifest), ['plugins', 'notify'])
  assert.match(lint({ ...crm, uses: ['crm'] }), /uses/)
  assert.match(lint({ ...crm, provides: { about: 'x', docs: 'a.md' } }), /provides：需要同时填写 server/)
  assert.match(lint({ ...lender, provides: { about: 'x', docs: 'missing.md' } }), /找不到 missing\.md/)
})

test('a page uses the program of another plugin on the project the user chose', unix, async t => {
  const { a, b, wrong, call, agree, text, others, sent, used, go, dir } = await setup(t)
  await agree()
  const page: PluginPage = await call('plugins:openApp', 'user:crm'), use = (project?: string) => call('plugins:use', page.token, 'ledger', project)
  assert.deepEqual(page.me, { id: 'owner', name: '主人', owner: true })
  const at = await others(page) + 'ledger/', policy = (await text(page, 'index.html')).headers.get('Content-Security-Policy')!
  assert.ok(policy.includes(' ' + await others(page)) && policy.includes(' ' + (await others(page)).replace('http', 'ws')))
  assert.equal((await fetch(at + 'who')).status, 404, 'nothing before it is chosen')
  const first = await use()
  assert.deepEqual([first.state, first.name, first.kinds.map((k: any) => k.kind)], ['choose', '账本', ['book']])
  await assert.rejects(use(wrong), /不是「账本」的项目/)
  await assert.rejects(use(join(dir, 'nowhere')), /不是/)
  assert.deepEqual(await use(a), { state: 'ready', name: '账本', project: { name: '甲 账' } })
  assert.deepEqual(used, [a])
  // Whatever the page says about itself is put aside.
  const seen = await who(at, { headers: { Origin: 'null', 'X-Bohu-User': 'someone', 'X-Bohu-From': 'ledger', 'X-Bohu-Project': 'x' } })
  assert.deepEqual([seen.project, seen.file, seen.from, seen.user, seen.called], [a, join(a, '账.ledger'), 'crm', 'owner', '主人'])
  const ws = new WebSocket(at.replace('http', 'ws') + 'live'), heard: string[] = []
  ws.onmessage = ({ data }) => { heard.push(data) }
  await until(() => heard[0] === 'project ' + a)
  assert.equal((await fetch(at + 'who', { headers: { Origin: 'https://evil.test' } })).status, 403)
  // It belongs to no project, so another one that is opened changes nothing.
  await go(b)
  assert.equal((await who(at)).project, a)
  // Remembered, and changed for everybody at once.
  const again: PluginPage = await call('plugins:openApp', 'user:crm')
  assert.equal((await call('plugins:use', again.token, 'ledger')).state, 'ready')
  sent.length = 0
  assert.equal((await use('')).state, 'choose')
  assert.equal((await use(b)).project.name, '乙账')
  await until(() => sent.some(([channel, keys]) => channel === 'plugins:changed' && (keys as string[]).includes('user:crm')), 'the other pages were not told')
  let over = false; ws.onclose = () => { over = true }
  await call('plugins:close', page.token)
  await until(() => over, 'the socket stays'); assert.equal((await fetch(at + 'who')).status, 404)
})

test('it ends with the permission, with the other plugin, and is not there without being declared', unix, async t => {
  const { a, call, agree, others } = await setup(t)
  await agree()
  const other: PluginPage = await call('plugins:openApp', 'user:other')
  assert.equal(await others(other), '')
  await assert.rejects(call('plugins:use', other.token, 'ledger', a), /uses/)
  const page: PluginPage = await call('plugins:openApp', 'user:crm'), at = await others(page) + 'ledger/'
  await call('plugins:use', page.token, 'ledger', a)
  await who(at)
  assert.equal((await call('plugins:status'))['user:ledger'].pages, 1)
  await call('plugins:enable', 'user:ledger', false)
  assert.equal((await fetch(at + 'who')).status, 503)
  assert.deepEqual(await call('plugins:use', page.token, 'ledger'), { state: 'off', name: '账本' })
  await assert.rejects(call('plugins:call', page.token, 'plugins.use', ['ledger']), /启用/)
  await agree()
  await call('plugins:use', page.token, 'ledger')
  await until(async () => (await fetch(at + 'who')).status === 200)
  await call('plugins:permit', 'user:crm', 'plugins', false)
  assert.equal((await fetch(at + 'who')).status, 404)
})
test('one that does not offer itself cannot be used', unix, async t => {
  const { a, call, agree } = await setup(t, { provides: false })
  await agree()
  const page: PluginPage = await call('plugins:openApp', 'user:crm')
  assert.equal((await call('plugins:use', page.token, 'ledger', a)).state, 'off')
})

test('a colleague gets one plugin and nothing else', unix, async t => {
  const { a, b, call, agree, share, go } = await setup(t)
  await agree()
  const { lan, guests, state, base, post, join } = await share()
  assert.equal((await post('/api/join', { code: '0'.repeat(32), name: '小王' })).status, 403)
  guests.share('user:crm')
  const [{ code }] = guests.shares()
  assert.equal((await post('/api/join', { code, name: '   ' })).status, 403, 'nobody without a name')
  const wang = await join(code, ' 小王 ', 1), li = await join(code, '小李', 2)
  assert.equal(await (await wang.get('/')).text(), 'page /guest.html')
  assert.deepEqual((await wang.ask('plugins:shared')).value, [{ key: 'user:crm', name: '客户' }])
  // Everything a phone of the user may do is closed, whatever it is called.
  for (const channel of [...phoneChannels, 'agent:snapshot', 'fs:list', 'plugins:enable', 'plugins:permit', 'phone:share', 'projects:list']) if (!guestChannels.has(channel)) { lan.registry.handle(channel, () => 'let in'); const { status, value } = await wang.ask(channel, '/'); assert.deepEqual([status, value.error], [500, '没有权限'], channel) }
  for (const path of ['/api/asset/local/x', '/api/upload?dir=/&name=x']) assert.equal((await wang.get(path)).status, 404, path)
  assert.match((await wang.ask('plugins:openApp', 'user:other')).value.error, /没有分享/)
  assert.match((await wang.ask('plugins:openApp', 'user:ledger')).value.error, /没有分享/)
  // Where the data lies is not theirs to say.
  const page: PluginPage = (await wang.ask('plugins:openApp', 'user:crm')).value
  assert.equal(page.me!.name, '小王'); assert.ok(!page.me!.owner && /^[a-f0-9-]{36}$/.test(page.me!.id))
  assert.match((await wang.ask('plugins:call', page.token, 'plugins.use', ['ledger'])).value.error, /先在电脑上/)
  assert.equal((await wang.ask('plugins:use', page.token, 'ledger', a)).value.state, 'choose')
  const mine: PluginPage = await call('plugins:openApp', 'user:crm')
  await call('plugins:use', mine.token, 'ledger', a)
  assert.equal((await wang.ask('plugins:call', page.token, 'plugins.use', ['ledger'])).value.state, 'ready')
  const at = `${base}/plugin/${page.token}/use/ledger/`, seen = await who(at, { headers: { Origin: 'null', cookie: wang.cookie, 'X-Bohu-User': 'owner' } })
  assert.deepEqual([seen.project, seen.user, seen.called, seen.device, seen.headers.cookie], [a, page.me!.id, '小王', 'computer', undefined])
  assert.equal((await li.ask('plugins:call', page.token, 'plugins.use', ['ledger'])).status, 500, 'a page of somebody else')
  await go(b)
  assert.equal((await who(at)).project, a, 'the user opened another project')
  // The other pass is no use for this, and this one is none for a phone.
  state.phones = true
  assert.equal((await fetch(base + '/api/session', { headers: { cookie: wang.cookie.replace('bohu_guest', 'bohu_phone') } })).status, 401)
  assert.equal((await (await wang.get('/api/session')).json()).guest, true)
  // Taken back, it is over at once.
  const id = page.me!.id
  lan.drop('guest:' + id); guests.remove(id)
  assert.equal((await fetch(at + 'who')).status, 404); assert.equal((await wang.get('/api/session')).status, 401)
  assert.equal((await li.ask('plugins:shared')).status, 200)
  guests.unshare('user:crm')
  assert.deepEqual((await li.ask('plugins:shared')).value, [])
  assert.match((await li.ask('plugins:openApp', 'user:crm')).value.error, /已停止/)
})
test('a colleague hears only of the plugin that is shared', unix, async t => {
  const { agree, share } = await setup(t)
  await agree()
  const { lan, guests, base, join } = await share()
  guests.share('user:crm')
  const wang = await join(guests.shares()[0].code, '小王', 1), stop = new AbortController(), heard: string[] = []
  const stream = await fetch(base + '/api/events?client=' + '1'.repeat(36), { headers: { cookie: wang.cookie }, signal: stop.signal })
  void (async () => { for await (const part of stream.body! as any) heard.push(Buffer.from(part).toString()) })().catch(() => {})
  await wang.ask('plugins:shared')
  lan.broadcast('project:changed', { path: '/secret' }); lan.broadcast('fs:changed', ['/secret']); lan.broadcast('plugins:changed', ['user:secret']); lan.broadcast('plugins:changed', ['user:secret', 'user:crm'])
  await until(() => heard.join('').includes('user:crm'))
  assert.ok(!heard.join('').includes('secret'), heard.join(''))
  stop.abort()
})
test('people stay who they are, and passes of the two kinds never mix', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'guests-')); t.after(() => fs.rm(dir, { recursive: true, force: true }))
  let now = 1e12
  const enter = (g: ReturnType<typeof phoneGuests>, plugin: string, name: string, before?: string) => { g.share(plugin); const r = g.ask(g.shares().find((s) => s.plugin === plugin)!.code, name, '10.0.0.' + Math.random(), before)!; g.answer(r.id, true); const got = g.collect(r.id); assert.ok(got.state === 'allowed'); assert.equal(g.collect(r.id).state, 'gone'); return got.token }
  const guests = phoneGuests(dir, () => now), first = enter(guests, 'user:a', '小王'), one = guests.find(first)!
  const second = enter(guests, 'user:b', '小王', one.id), two = guests.find(second)!
  assert.deepEqual([two.id, two.plugins], [one.id, ['user:a', 'user:b']]); assert.equal(guests.find(first), undefined)
  assert.equal(phoneDevices(dir).find(second), undefined)
  // After a restart everything is as it was: who they are, what is shared, and the links.
  guests.unshare('user:a'); guests.call('  陈姐\n'); const links = guests.shares()
  const later = phoneGuests(dir, () => now)
  assert.deepEqual([later.shares(), later.owner, later.find(second)!.plugins], [links, '陈姐', ['user:b']])
  later.remove(two.id, 'user:b'); assert.deepEqual(later.list(() => false)[0].plugins, ['user:a'])
  assert.ok(!(await fs.readFile(join(dir, 'guests.json'), 'utf8')).includes(second), 'only the hash is kept')
  now += 91 * 864e5; assert.equal(later.find(second), undefined)
  assert.deepEqual([guestName('  a\n\tb‮ '), guestName('x'.repeat(50)).length, guestName(5)], ['a b', 20, ''])
  // One address cannot fill the list of requests.
  const busy = phoneGuests(dir); busy.share('p'); const code = busy.shares()[0].code
  assert.equal([1, 2, 3, 4, 5].filter(() => busy.ask(code, 'x', '10.0.0.1')).length, 3)
})
test('what is shared is there again after a restart, only while the plugin runs, and never for phones', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'share-')); t.after(() => fs.rm(dir, { recursive: true, force: true }))
  let running = ['user:a']
  const client = () => {
    const calls = new Map<string, (...args: any[]) => any>()
    const access = phoneAccess({
      directory: dir, notify: () => {}, owner: () => 'zzq', addresses: () => ['127.0.0.1'], bind: '127.0.0.1', platform: 'darwin', shared: (keys) => running.filter((k) => keys.includes(k)).map((key) => ({ key, name: key })),
      serve: async () => new Response('x'), pluginOpen: () => false, page: async () => ({ type: 'text/html', body: Buffer.from('') }), root: () => null, inside: async () => false,
      forward: { request: () => { throw Error() }, upgrade: () => { throw Error() } },
    } as unknown as Parameters<typeof phoneAccess>[0])
    access.register({ handle: (channel, handler) => { calls.set(channel, handler) } })
    t.after(() => access.stop())
    return { access, call: (channel: string, ...args: unknown[]): Promise<PhoneStatus> => calls.get('phone:' + channel)!({}, ...args) }
  }
  const open = (link: string) => fetch(new URL('/', link)).then(() => true, () => false), link = (s: PhoneStatus) => s.shares[0]?.link
  const one = client(); await one.access.resume(); assert.deepEqual((await one.call('status')).shares, [])
  assert.equal((await one.call('status')).owner, 'zzq'); assert.equal((await one.call('call', '陈姐')).owner, '陈姐')
  const first = link(await one.call('share', 'user:a', true))!
  assert.ok(await open(first)); await one.access.stop(); assert.ok(!await open(first))

  const two = client(); assert.deepEqual((await two.call('status')).shares, [], 'not before the plugins are known')
  await two.access.resume()
  const now = await two.call('status'); assert.deepEqual([link(now), now.on, now.link, now.owner], [first, false, undefined, '陈姐'])
  // Switched off it is no reason to listen. Removed, it is forgotten.
  const settled = async (on: boolean) => { for (let n = 0; n < 100 && await open(first) !== on; n++) await new Promise((r) => setTimeout(r, 10)); assert.equal(await open(first), on) }
  running = []; two.access.broadcast('plugins:changed'); await settled(false)
  running = ['user:a']; two.access.broadcast('plugins:changed'); await settled(true)
  two.access.gone('user:a'); await settled(false); await two.access.stop()
  const three = client(); await three.access.resume(); assert.ok(!await open(first))
})
