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
  const placed: string[] = [], host: OfferHost = { installed: () => here, busy: () => open, changed: () => {}, place: async (_, dir, r) => { const version = await fs.readFile(join(dir, 'index.html'), 'utf8'); placed.push(version); here = { version, ours: true, permissions: r.permissions, opens: r.opens } } }
  const offers = new PluginOffers(join(base, 'offers'), [{ id: 'grid', name: '表', about: '', color: '#000000', origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, publicKey }], '0.2.0', host, 'test-x64')
  await offers.start()
  t.after(() => offers.dispose())
  return { base, offers, add, publish, placed, served, asked, publicKey, pair, set: (v: typeof here) => { here = v }, busy: (v: boolean) => { open = v }, take: (version: string) => { releases = releases.filter((r) => r.version !== version) }, here: () => here }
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
  assert.deepEqual([placed.at(-1), offers.list()[0].asks], ['1.1.0', { version: '1.2.0', permissions: ['network'], opens: [] }])
  await offers.install('grid', { version: '1.2.0', permissions: ['network'], opens: [] })
  assert.deepEqual([placed.at(-1), offers.list()[0].asks], ['1.2.0', undefined])
  // Taken back: the one before returns.
  take('1.2.0'); publish(); await offers.refresh()
  assert.equal(placed.at(-1), '1.1.0')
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
