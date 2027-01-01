import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PluginOffers, verifyOffer, type OfferHost } from '../src/main/plugins/offers.ts'
import { contents } from '../src/main/plugins/store.ts'
import { pluginOrigin } from '../src/main/plugins/catalog.ts'
import { parseDirectory } from '../src/main/plugins/directory.ts'
import { directory, offered, own } from '../src/main/plugins/offered.ts'
// @ts-expect-error A script without types.
import { pack } from '../scripts/release/pluginPackage.mjs'

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
async function setup(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'offers-'))), pair = generateKeyPairSync('ed25519'), served = new Map<string, Buffer>(), asked: string[] = []
  const server = createServer((req, res) => { const name = req.url!.split('?')[0].slice(1), data = served.get(name); asked.push(name); if (data) res.end(data); else res.writeHead(404).end() })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(async () => { server.close(); server.closeAllConnections(); await fs.rm(base, { recursive: true, force: true }) })
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }) as string
  let serial = 0, releases: any[] = []
  const publish = (id = 'grid', key = pair.privateKey) => { const list = { kind: 'bohu-plugin', id, serial: ++serial, releases }; served.set('index.json', Buffer.from(JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), key).toString('base64') }))) }
  /** Builds one and puts it in front of the list. */
  const add = async (version: string, more: { app?: string; manifest?: object; listed?: object; platform?: string } = {}) => {
    const dir = join(base, 'build-' + version); await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(join(dir, 'plugin.json'), JSON.stringify({ id: 'grid', name: '表', version, api: 1, app: { entry: 'index.html' }, ...more.manifest })); await fs.writeFile(join(dir, 'index.html'), version)
    const data: Buffer = pack(dir, 'grid'), platform = more.platform ?? 'test-x64'
    served.set(`${version}-${platform}.tgz`, data)
    releases = [{ version, app: more.app ?? '0.1.0', permissions: [], opens: [], platforms: { [platform]: { size: data.length, sha256: sha256(data), content: (await contents(dir)).digest } }, ...more.listed }, ...releases]
  }
  let here: ReturnType<OfferHost['installed']>, open = false
  const placed: string[] = [], host: OfferHost = { installed: () => here, busy: () => open, changed: () => {}, place: async (_, dir, r) => { const version = await fs.readFile(join(dir, 'index.html'), 'utf8'); placed.push(version); here = { version, ours: true, permissions: r.permissions, opens: r.opens, extends: r.adds } } }
  const args: ConstructorParameters<typeof PluginOffers> = [join(base, 'offers'), [{ id: 'grid', name: '表', about: '', color: '#000000', origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, publicKey }], '0.2.0', host, 'test-x64'], offers = new PluginOffers(...args)
  await offers.start()
  t.after(() => offers.dispose())
  /** The client is started again. */
  const next = async () => { const again = new PluginOffers(...args); await again.start(); t.after(() => again.dispose()); return again }
  return { base, offers, next, add, publish, placed, served, asked, publicKey, pair, set: (v: typeof here) => { here = v }, busy: (v: boolean) => { open = v }, take: (version: string) => { releases = releases.filter((r) => r.version !== version) }, here: () => here }
}

test('nothing is fetched before the user agreed to what the list says', async t => {
  const { offers, add, publish, placed, asked, base } = await setup(t)
  assert.equal(offers.list()[0].unavailable, 'offline')
  await assert.rejects(offers.install('grid', { version: '1.0.0', permissions: [], opens: [] }), /检查网络/)
  await add('1.0.0', { manifest: { permissions: ['network'] }, listed: { permissions: ['network'] } }); publish(); await offers.refresh()
  const [offer] = offers.list()
  assert.deepEqual([offer.version, offer.permissions, offer.installed, offer.unavailable], ['1.0.0', ['network'], false, undefined])
  assert.ok(!asked.some((name) => name.endsWith('.tgz')))
  await assert.rejects(offers.install('grid', { version: '1.0.0', permissions: [], opens: [] }), /重新确认/)
  await offers.install('grid', { version: '1.0.0', permissions: ['network'], opens: [] })
  assert.deepEqual([placed, offers.list()[0].installed, offers.list()[0].progress], [['1.0.0'], true, undefined])
  assert.deepEqual((await fs.readdir(join(base, 'offers'))), ['grid.json'], 'nothing is left of the download')
})

test('it stays up to date by itself, but not under an open page and not with more rights', async t => {
  const { offers, add, publish, placed, busy, take } = await setup(t)
  await add('1.0.0'); publish(); await offers.refresh()
  await offers.install('grid', { version: '1.0.0', permissions: [], opens: [] })
  busy(true); await add('1.1.0'); publish(); await offers.refresh()
  assert.deepEqual(placed, ['1.0.0'])
  busy(false); await offers.settle()
  assert.deepEqual(placed, ['1.0.0', '1.1.0'])
  await add('1.2.0', { manifest: { permissions: ['network'] }, listed: { permissions: ['network'] } }); publish(); await offers.refresh()
  assert.deepEqual([placed.at(-1), offers.list()[0].asks], ['1.1.0', { version: '1.2.0', permissions: ['network'], opens: [], extends: [] }])
  await offers.install('grid', { version: '1.2.0', permissions: ['network'], opens: [] })
  assert.deepEqual([placed.at(-1), offers.list()[0].asks], ['1.2.0', undefined])
  // Taken back: the one before returns.
  take('1.2.0'); publish(); await offers.refresh()
  assert.equal(placed.at(-1), '1.1.0')
})

test('what came while a page was open is kept, and is there when it closes or at the next start', async t => {
  const { base, offers, add, publish, placed, asked, busy, next } = await setup(t), fetched = () => asked.filter((name) => name.endsWith('.tgz')).length, left = async () => (await fs.readdir(join(base, 'offers'))).sort()
  await add('1.0.0'); publish(); await offers.refresh()
  await offers.install('grid', { version: '1.0.0', permissions: [], opens: [] })
  busy(true); await add('1.1.0'); publish(); await offers.refresh(); await offers.settle(); await offers.refresh()
  assert.deepEqual([placed, fetched(), await left()], [['1.0.0'], 2, ['grid.json', 'ready-grid']], 'fetched once')
  busy(false); await offers.settle()
  assert.deepEqual([placed, fetched(), await left()], [['1.0.0', '1.1.0'], 2, ['grid.json']], 'without fetching it again')
  // The page is never closed, only the client.
  busy(true); await add('1.2.0'); publish(); await offers.refresh(); offers.dispose()
  busy(false); const later = await next()
  assert.deepEqual([placed.at(-1), fetched(), await left()], ['1.2.0', 3, ['grid.json']])
  // Changed on the disk meanwhile, it is not used.
  busy(true); await add('1.3.0'); publish(); await later.refresh(); later.dispose()
  await fs.writeFile(join(base, 'offers/ready-grid/index.html'), 'something else')
  busy(false); const last = await next()
  assert.deepEqual([placed.at(-1), await left()], ['1.2.0', ['grid.json']])
  await last.refresh(); assert.equal(placed.at(-1), '1.3.0')
})

test('one the user put there is left alone', async t => {
  const { offers, add, publish, placed, set } = await setup(t)
  set({ version: '0.9.0', ours: false, permissions: [], opens: [] })
  await add('1.0.0'); publish(); await offers.refresh()
  assert.deepEqual([placed, offers.list()[0].installed, offers.list()[0].asks], [[], true, undefined])
})

test('only what the key of this plugin signed counts, and only exactly those files', async t => {
  const { offers, add, publish, placed, served, publicKey } = await setup(t), wrong = generateKeyPairSync('ed25519').privateKey, agree = { version: '1.0.0', permissions: [], opens: [] }
  await add('1.0.0')
  publish('grid', wrong); await offers.refresh()
  assert.equal(offers.list()[0].unavailable, 'offline')
  publish('other'); await offers.refresh()
  assert.equal(offers.list()[0].unavailable, 'offline', 'a list about another plugin')
  publish(); const good = served.get('index.json')!, bytes = served.get('1.0.0-test-x64.tgz')!
  assert.throws(() => verifyOffer({ ...JSON.parse(good.toString()), serial: 99 }, 'grid', publicKey), /signature/)
  await offers.refresh()
  const bad = Buffer.from(bytes); bad[bad.length - 20] ^= 1; served.set('1.0.0-test-x64.tgz', bad)
  await assert.rejects(offers.install('grid', agree), /校验失败/)
  assert.match(offers.list()[0].problem!, /校验失败/)
  served.set('1.0.0-test-x64.tgz', bytes)
  await offers.install('grid', agree)
  assert.deepEqual([placed, offers.list()[0].problem], [['1.0.0'], undefined])
})

test('a list that hides what the plugin asks for is refused', async t => {
  const { offers, add, publish, placed } = await setup(t)
  await add('1.0.0', { manifest: { permissions: ['network'] } }); publish(); await offers.refresh()
  await assert.rejects(offers.install('grid', { version: '1.0.0', permissions: [], opens: [] }), /与清单不符/)
  assert.deepEqual(placed, [])
})

test('it says when a newer application or another computer is needed', async t => {
  const { offers, add, publish } = await setup(t)
  await add('1.0.0', { platform: 'other-arm64' }); publish(); await offers.refresh()
  assert.equal(offers.list()[0].unavailable, 'platform')
  await add('1.1.0', { app: '9.0.0' }); publish(); await offers.refresh()
  assert.equal(offers.list()[0].unavailable, 'update')
})

test('what it adds to other plugins is agreed to like a permission', async t => {
  const { offers, add, publish, placed } = await setup(t), extend = (point: string) => ({ point, version: 1, id: 'board' })
  const one = { permissions: ['extends'], extends: ['table/field'] }
  // Left out of the list, it cannot be shown to anybody, so it is not installed.
  await add('0.9.0', { manifest: { extends: [extend('table/field')] }, listed: { permissions: ['extends'] } }); publish(); await offers.refresh()
  await assert.rejects(offers.install('grid', { version: '0.9.0', permissions: ['extends'], opens: [] }), /与清单不符/)
  await add('1.0.0', { manifest: { extends: [extend('table/field')] }, listed: one }); publish(); await offers.refresh()
  assert.deepEqual(offers.list()[0].extends, ['table/field'])
  await assert.rejects(offers.install('grid', { version: '1.0.0', permissions: ['extends'], opens: [] }), /重新确认/)
  await offers.install('grid', { version: '1.0.0', permissions: ['extends'], opens: [], extends: ['table/field'] })
  await add('1.1.0', { manifest: { extends: [extend('table/field'), extend('mail/send')] }, listed: { permissions: ['extends'], extends: ['table/field', 'mail/send'] } }); publish(); await offers.refresh()
  assert.deepEqual([placed, offers.list()[0].asks], [['1.0.0'], { version: '1.1.0', permissions: [], opens: [], extends: ['mail/send'] }])
})

test('a newer signed list adds and removes plugins, and cannot name ours or another place', async t => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'directory-'))), pair = generateKeyPairSync('ed25519'), other = generateKeyPairSync('ed25519'), served = new Map<string, string>()
  const pem = (p: typeof pair) => p.publicKey.export({ type: 'spki', format: 'pem' }) as string, put = (name: string, value: object, key = pair.privateKey) => { served.set(name, JSON.stringify({ ...value, signature: sign(null, Buffer.from(JSON.stringify(value)), key).toString('base64') })) }
  const server = createServer((req, res) => { const data = served.get(req.url!.split('?')[0].slice(1)); if (data) res.end(data); else res.writeHead(404).end() })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(async () => { server.close(); server.closeAllConnections(); await fs.rm(base, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, one = (id: string, more = {}) => ({ id, name: id, about: 'x', color: '#000000', publicKey: pem(pair), ...more })
  const list = (serial: number, ...plugins: object[]) => ({ kind: 'bohu-plugin-offers', serial, plugins })
  const release = { version: '1.0.0', app: '0.1.0', permissions: [], opens: [], platforms: { any: { size: 1, sha256: '0'.repeat(64), content: '0'.repeat(64) } } }
  for (const id of ['grid', 'late']) put(id + '/index.json', { kind: 'bohu-plugin', id, serial: 1, releases: [release] })
  const open = async (serial = 1) => { const o = new PluginOffers(join(base, 'offers'), [{ ...one('grid'), origin: origin + 'grid/' }], '0.2.0', { installed: () => undefined, busy: () => false, changed: () => {}, place: async () => {} }, 'test-x64', { origin, publicKey: pem(pair), serial, reserved: ['cut'] }); await o.start(); t.after(() => o.dispose()); return o }
  const ids = (o: PluginOffers) => o.list().map((p) => p.id + (p.unavailable ? '?' : ''))
  const offers = await open()
  await offers.refresh(); assert.deepEqual(ids(offers), ['grid'], 'no list is fine')
  put('offers.json', list(2, one('late')), other.privateKey); await offers.refresh(); assert.deepEqual(ids(offers), ['grid'], 'not ours')
  put('offers.json', list(1, one('late'))); await offers.refresh(); assert.deepEqual(ids(offers), ['grid'], 'not newer')
  put('offers.json', list(2, one('grid'), one('late', { origin: 'https://elsewhere.test/', words: { en: { name: 'Late', about: 'Later' } } }), one('cut'))); await offers.refresh()
  assert.deepEqual([ids(offers), offers.list()[1].words?.en?.name, offers.name('late')], [['grid', 'late'], 'Late', 'late'])
  // Without a network the last one is used, unless the application came with a newer one.
  served.clear()
  assert.deepEqual([ids(await open()), ids(await open(3))], [['grid', 'late'], ['grid']])
  // With another key, what the old one signed is not believed.
  put('offers.json', list(4, one('grid', { publicKey: pem(other) }))); await offers.refresh(); assert.deepEqual(ids(offers), ['grid?'])
})

test('the list the application comes with can be published', () => {
  assert.deepEqual(parseDirectory(JSON.parse(JSON.stringify(directory))), directory)
  assert.ok(offered.every((o) => o.origin === pluginOrigin + o.id + '/' && !own.some((p) => p.id === o.id)))
})
