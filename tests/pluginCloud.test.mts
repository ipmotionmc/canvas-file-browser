import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { PluginInfo, PluginOffer } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { parseCatalog, pluginPublicKey, verifyCatalog, type PluginCatalog, type PluginRelease } from '../src/main/plugins/catalog.ts'
import { PluginCloud } from '../src/main/plugins/cloud.ts'
import { own } from '../src/main/plugins/offered.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import { contents } from '../src/main/plugins/store.ts'
import { pack, withoutRelease, withRelease } from '../scripts/release/pluginPackage.mjs'
import { releasePublicKey } from '../src/main/updates/releaseKey.ts'

const keys = generateKeyPairSync('ed25519'), publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const signed = (list: object, key = keys.privateKey) => JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), key).toString('base64') })
const until = async (done: () => Promise<boolean>) => { for (let n = 0; n < 200; n++) { if (await done()) return; await wait(10) } throw Error('Timeout') }
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const files = (version: string, more: object = {}, text = version) => ({
  'plugin.json': JSON.stringify({ id: 'demo', name: '示例', version, api: 1, views: [{ id: 'main', title: '示例', entry: 'ui/index.html', files: ['*.demo'], bare: true }], ...more }),
  'ui/index.html': '<p>' + text + '</p>', ['ui/' + 'long-folder-name/'.repeat(6) + 'a.txt']: 'long',
})

/** An application that offers one plugin of ours, and a CDN beside it. The profile is new, or from when the plugin came with the application. */
async function setup(t: TestContext, { used = true, had = [] as string[], drawn = false } = {}) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-cloud-')))
  const root = join(base, '项目'), userData = join(base, 'data')
  const put = async (dir: string, all: Record<string, string>) => { for (const [path, text] of Object.entries(all)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
  await put(root, { 'a.demo': 'hello' })
  if (used) await put(userData, { 'plugin-data/demo/storage.json': '{"mine":1}' })
  const served = new Map<string, Buffer | string>(), asked: string[] = []
  const server = createServer((req, res) => {
    const name = req.url!.split('?')[0].slice(1), body = served.get(name)
    asked.push(name)
    if (body === undefined) { res.writeHead(404); res.end() } else res.end(body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
  let list: PluginCatalog | undefined, count = 0
  const release = async (version: string, more: object = {}, patch: Partial<PluginRelease> = {}, text?: string): Promise<PluginRelease> => {
    const dir = join(base, 'build-' + count++)
    await put(dir, files(version, more, text))
    const archive: Buffer = pack(dir, 'demo')
    served.set('demo/' + version + '.tgz', archive)
    return { version, app: '0.1.0', size: archive.length, sha256: sha(archive), content: (await contents(dir)).digest, permissions: (more as { permissions?: string[] }).permissions ?? [], opens: ['*.demo'], ...patch }
  }
  const announce = (next: PluginCatalog) => { list = next; served.set('index.json', signed(next)) }
  const publish = async (...args: Parameters<typeof release>) => announce(withRelease(list, 'demo', await release(...args)))
  const window = (id: string): Caller & { events: unknown[][] } => { const events: unknown[][] = []; return { id, events, send: (...args) => { events.push(args) }, onClose: () => {} } as never }
  const me = window('1')
  const running: PluginService[] = []
  const plugins = [{ id: 'demo', name: '示例', about: '', color: '#123456', had: had as never, ...(drawn && { drawn: true as const }) }]
  const start = async (app = '0.2.0') => {
    const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), sent: unknown[][] = []
    const service = new PluginService({ userData, pages: (token) => 'cfb://plugin/' + token + '/', root: () => root, broadcast: (...args) => { sent.push(args) }, cloud: { app, publicKey, origin, plugins } })
    running.push(service)
    await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
    const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
    const refresh = async () => { await (service as unknown as { cloud: PluginCloud }).cloud.refresh(); return version() }
    const plugin = async (): Promise<PluginInfo | undefined> => (await call('plugins:list')).find((p: PluginInfo) => p.id === 'demo')
    const version = async () => (await plugin())?.manifest?.version
    const offer = async (): Promise<PluginOffer> => (await call('plugins:offers'))[0]
    const install = async (seen?: object) => { const o = await offer(); await call('plugins:installOffer', 'demo', seen ?? { version: o.version, permissions: o.permissions, opens: o.opens }); return version() }
    const shown = async (token: string) => { const rest = token + '/ui/ui/index.html'; return (await service.serve(new Request('cfb://plugin/' + rest), rest)).text() }
    return { service, call, sent, shown, refresh, plugin, version, offer, install, open: () => call('plugins:open', 'builtin:demo', 'main', join(root, 'a.demo')) }
  }
  t.after(async () => { for (const s of running) await s.dispose(); server.close(); await fs.rm(base, { recursive: true, force: true }) })
  return { userData, folder: join(userData, 'plugin-runtime/cloud'), served, asked, publish, release, announce, start, current: () => list!, put }
}

test('the list of plugins has a key of its own, and the application carries the public one', async () => {
  assert.equal(pluginPublicKey, await fs.readFile(new URL('../scripts/release/plugins-public.pem', import.meta.url), 'utf8'))
  assert.notEqual(pluginPublicKey, releasePublicKey)
})

test('a list counts only when it is signed and names plain versions in order', () => {
  const release = { version: '1.1.0', app: '0.1.0', size: 10, sha256: 'a'.repeat(64), content: 'b'.repeat(64), permissions: [], opens: [] }
  const list = (patch: object = {}, more: object[] = []) => ({ kind: 'bohu-plugins', serial: 1, plugins: { demo: [{ ...release, ...patch }, ...more] } })
  assert.equal(verifyCatalog(JSON.parse(signed(list())), publicKey).plugins.demo[0].version, '1.1.0')
  assert.throws(() => verifyCatalog({ ...JSON.parse(signed(list())), serial: 9 }, publicKey), /signature/)
  assert.throws(() => verifyCatalog(JSON.parse(signed(list(), generateKeyPairSync('ed25519').privateKey)), publicKey), /signature/)
  // Added later, unknown here: still covered by the signature and otherwise ignored.
  assert.ok(verifyCatalog(JSON.parse(signed({ ...list(), more: 1 })), publicKey))
  for (const bad of [{ ...list(), kind: 'bohu-runtime' }, { ...list(), serial: 0 }, { ...list(), plugins: { '../x': [release] } }, list({ version: '../1' }), list({ version: '1.1' }), list({ size: 2 ** 30 }), list({ sha256: 'x' }), list({}, [release]), list({}, [{ ...release, version: '1.2.0' }])])
    assert.throws(() => parseCatalog(bad), /Invalid plugin list/, JSON.stringify(bad).slice(0, 90))
})

test('a new profile has none of ours, and gets one with the permissions that were shown', async t => {
  const { publish, start, asked, folder, userData } = await setup(t, { used: false })
  let app = await start()
  assert.deepEqual(await app.call('plugins:list'), [])
  assert.deepEqual([(await app.offer()).unavailable, (await app.offer()).pending], ['offline', undefined])
  await assert.rejects(app.install({ version: '1.0.0', permissions: [], opens: ['*.demo'] }), /检查网络/)
  await publish('1.0.0', { permissions: ['project:read'] })
  assert.equal(await app.refresh(), undefined, 'nothing comes by itself')
  assert.ok(!asked.some((a) => a.endsWith('.tgz')))
  const offer = await app.offer()
  assert.deepEqual([offer.official, offer.installed, offer.version, offer.permissions, offer.opens], [true, false, '1.0.0', ['project:read'], ['*.demo']])
  for (const seen of [{ ...offer, permissions: [] }, { ...offer, opens: [] }, { ...offer, version: '0.9.0' }, undefined as never]) await assert.rejects(app.call('plugins:installOffer', 'demo', seen), /重新确认权限/)
  assert.equal(await app.plugin(), undefined)
  assert.equal(await app.install(), '1.0.0')
  assert.equal((await app.offer()).installed, true)
  const page = await app.open()
  assert.deepEqual([page.bare, page.key], [true, 'builtin:demo'])
  assert.match(await app.shown(page.token), /1\.0\.0/)
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.0.0'], 'no download is left behind')
  await app.service.dispose()
  const before = asked.length
  app = await start()
  assert.equal(await app.version(), '1.0.0')
  assert.equal(asked.length, before, 'a start waits for no server')
  assert.deepEqual(JSON.parse(await fs.readFile(join(userData, 'plugins-more.json'), 'utf8')).own, ['demo'])
})

test('one that is removed takes its rights along and leaves its data', async t => {
  const { publish, start, folder, userData } = await setup(t, { used: false }), app = await start()
  await publish('1.0.0'); await app.refresh(); await app.install()
  const page = await app.open()
  await app.call('plugins:call', page.token, 'storage.set', ['mine', 1])
  await app.call('plugins:permit', 'builtin:demo', 'files', false)
  await app.call('plugins:enable', 'builtin:demo', false)
  assert.deepEqual(await app.call('plugins:remove', 'builtin:demo'), [])
  assert.equal(await app.shown(page.token), 'expired')
  await assert.rejects(fs.access(join(folder, 'demo')))
  assert.equal(await app.refresh(), undefined, 'it does not come back')
  assert.equal(await fs.readFile(join(userData, 'plugin-data/demo/storage.json'), 'utf8'), '{"mine":1}')
  assert.equal(await app.install(), '1.0.0')
  assert.deepEqual([(await app.plugin())!.state, (await app.plugin())!.denied], ['on', []], 'agreed to again')
  assert.equal(await app.call('plugins:call', (await app.open()).token, 'storage.get', ['mine']), 1)
})

test('whoever used one before keeps it, also when there is no connection at first', async t => {
  const { publish, start, served, folder, userData, put } = await setup(t, { had: ['project:read'] })
  await put(userData, { 'plugins.json': JSON.stringify({ version: 1, enabled: {}, disabled: ['builtin:demo'], plain: [] }), 'plugin-runtime/builtin/demo/plugin.json': '{}' })
  let app = await start()
  assert.equal(await app.refresh(), undefined)
  assert.deepEqual([(await app.offer()).pending, (await app.offer()).unavailable], [true, 'offline'])
  await app.service.dispose()
  // The list arrives and the archive does not. The next look brings it.
  await publish('1.0.0', { permissions: ['project:read'] })
  const archive = served.get('demo/1.0.0.tgz')!
  served.delete('demo/1.0.0.tgz')
  t.mock.method(console, 'warn', () => {})
  app = await start()
  assert.equal(await app.refresh(), undefined)
  assert.equal((await app.offer()).pending, true)
  assert.ok((await app.offer()).problem)
  served.set('demo/1.0.0.tgz', archive)
  assert.equal(await app.refresh(), '1.0.0', 'without a question')
  assert.equal((await app.plugin())!.state, 'off', 'as it was')
  assert.equal((await app.offer()).problem, undefined)
  await app.call('plugins:enable', 'builtin:demo', true)
  assert.equal(await app.call('plugins:call', (await app.open()).token, 'storage.get', ['mine']), 1, 'with its data')
  await assert.rejects(fs.access(join(userData, 'plugin-runtime/builtin')), 'the copy of the earlier version is gone')
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.0.0'])
  // Removed is removed, although its data is still there.
  await app.call('plugins:remove', 'builtin:demo')
  await app.service.dispose()
  assert.equal(await (await start()).refresh(), undefined)
})

test('what else tells that a plugin was used', async t => {
  for (const [trace, drawn, kept] of [['thumbs/plugin-1.png', true, true], ['thumbs/plugin-1.png', false, false], ['thumbs/1.png', true, false], ['plugin-activity/builtin-demo.json', false, true], ['plugin-activity/user-demo.json', false, false], ['plugins/demo/ui.html', false, false]] as const) {
    const { publish, start, userData, put } = await setup(t, { used: false, drawn })
    await put(userData, { [trace]: '' }); await publish('1.0.0')
    const app = await start()
    assert.equal(await app.refresh(), kept ? '1.0.0' : undefined, trace)
    await app.service.dispose()
  }
})

test('the rights of ours come with our signature, not with the name', async t => {
  const { publish, start, userData, put, folder, served } = await setup(t, { used: false })
  // The same files, put where plugins of the user are, and where ours would be, without a list that names them. With one
  // the client would install it by itself, a moment after it started.
  await publish('1.0.0')
  const list = served.get('index.json')!
  served.delete('index.json')
  await put(join(userData, 'plugins/demo'), files('1.0.0')); await put(join(folder, 'demo/1.0.0'), files('1.0.0'))
  await put(join(userData), { 'plugins-more.json': JSON.stringify({ version: 1, own: ['demo'] }) })
  let app = await start()
  assert.deepEqual((await app.call('plugins:list')).map((p: PluginInfo) => p.key), ['user:demo'])
  await assert.rejects(app.open(), /未启用/)
  await app.call('plugins:enable', 'user:demo', true, [], { opens: ['*.demo'] })
  const page = await app.call('plugins:open', 'user:demo', 'main', join(userData, '../项目/a.demo'))
  assert.deepEqual([page.bare, page.origin, page.key], [undefined, undefined, 'user:demo'])
  await app.service.dispose()
  // With the list, only files that are exactly the published ones.
  served.set('index.json', list)
  await put(join(folder, 'demo/1.0.0'), files('1.0.0', {}, 'other'))
  app = await start()
  await app.refresh()
  assert.match(await fs.readFile(join(folder, 'demo/1.0.0/ui/index.html'), 'utf8'), /1\.0\.0/, 'fetched again')
})

test('what the client says about ours is what the plugins say, and the permissions they had', async () => {
  for (const { id, name, about, had } of own) {
    const manifest = JSON.parse(await fs.readFile(new URL(`../plugins/${id}/plugin.json`, import.meta.url), 'utf8'))
    assert.deepEqual([manifest.id, manifest.name, manifest.description, manifest.permissions ?? []], [id, name, about, had])
  }
  assert.deepEqual(own.map((p) => p.id).sort(), (await fs.readdir(new URL('../plugins/', import.meta.url))).filter((n) => !n.startsWith('.')).sort())
})

test('a new version arrives by itself', async t => {
  const { publish, start, folder } = await setup(t), app = await start()
  await publish('1.0.0'); await app.refresh()
  await app.call('plugins:enable', 'builtin:demo', false)
  await publish('1.1.0')
  assert.equal(await app.refresh(), '1.1.0')
  assert.deepEqual(app.sent.filter(([name]) => name === 'plugins:changed').at(-1), ['plugins:changed', ['builtin:demo']])
  assert.equal((await app.plugin())!.state, 'off', 'still off')
  await app.call('plugins:enable', 'builtin:demo', true)
  assert.match(await app.shown((await app.open()).token), /1\.1\.0/)
  assert.deepEqual((await fs.readdir(join(folder, 'demo'))).sort(), ['1.0.0', '1.1.0'], 'no download is left behind')
})

test('an open page keeps its version until it is closed', async t => {
  const { publish, announce, current, start } = await setup(t), app = await start()
  await publish('1.0.0'); await app.refresh()
  const page = await app.open()
  await publish('1.1.0')
  assert.equal(await app.refresh(), '1.0.0')
  assert.equal(app.sent.filter(([name]) => name === 'plugins:changed').length, 1, 'only when it came')
  assert.match(await app.shown(page.token), /1\.0\.0/)
  // Closing and opening at once, as reloading does, already gets the new one.
  const [, next] = await Promise.all([app.call('plugins:close', page.token), app.open()])
  assert.match(await app.shown(next.token), /1\.1\.0/)
  assert.equal(await app.version(), '1.1.0')
  // All are taken back. Nobody's page is closed for that.
  announce(withoutRelease(withoutRelease(current(), 'demo', '1.1.0'), 'demo', '1.0.0'))
  assert.equal(await app.refresh(), '1.1.0')
  assert.match(await app.shown(next.token), /1\.1\.0/)
  await app.call('plugins:close', next.token)
  await until(async () => await app.version() === undefined)
  assert.equal((await app.offer()).pending, true)
})

test('a version taken back is left again, also for one that is not here yet', async t => {
  const { publish, announce, current, start, folder } = await setup(t)
  let app = await start()
  await publish('1.1.0'); await app.refresh(); await publish('1.2.0')
  assert.equal(await app.refresh(), '1.2.0')
  announce(withoutRelease(current(), 'demo', '1.2.0'))
  assert.equal(await app.refresh(), '1.1.0')
  // Only what is used stays after a restart.
  await app.service.dispose(); app = await start()
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.1.0'])
  assert.throws(() => withoutRelease(current(), 'demo', '9.9.9'), /not published/)
})

test('nothing but the exact published files ever runs', async t => {
  const { publish, release, announce, current, start, served, folder, asked } = await setup(t)
  t.mock.method(console, 'warn', () => {})
  let app = await start()
  // Another key, a damaged archive, files that differ from the list, a manifest that asks for more than the list says.
  await publish('1.1.0')
  const good = served.get('index.json')!, archive = served.get('demo/1.1.0.tgz') as Buffer
  served.set('index.json', signed(current(), generateKeyPairSync('ed25519').privateKey))
  assert.equal(await app.refresh(), undefined)
  served.set('index.json', good)
  served.set('demo/1.1.0.tgz', Buffer.alloc(archive.length, 1))
  assert.equal(await app.refresh(), undefined)
  served.set('demo/1.1.0.tgz', archive)
  assert.equal(await app.refresh(), '1.1.0', 'a damaged download is tried again')
  for (const [version, more, patch] of [['1.2.0', {}, { content: '0'.repeat(64) }], ['1.3.0', { permissions: ['network'] }, { permissions: [] }], ['1.4.0', { api: 2 }, {}], ['1.5.0', { id: 'other' }, {}], ['1.6.0', {}, { opens: [] }]] as const) {
    await publish(version, more, patch as object)
    assert.equal(await app.refresh(), '1.1.0', version)
    const before = asked.length
    await app.refresh()
    assert.ok(!asked.slice(before).some((a) => a.endsWith('.tgz')), 'not downloaded again')
  }
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.1.0'])
  // Changed on this computer: it does not run, and the real one is fetched again.
  await app.service.dispose()
  announce({ ...current(), serial: current().serial + 1, plugins: { demo: [await release('1.1.0')] } })
  await fs.writeFile(join(folder, 'demo/1.1.0/ui/index.html'), '<p>changed</p>')
  app = await start()
  assert.equal(await app.version(), undefined)
  assert.equal(await app.refresh(), '1.1.0')
  // A list that was tampered with is as good as none.
  await app.service.dispose()
  await fs.writeFile(join(folder, 'index.json'), signed(current(), generateKeyPairSync('ed25519').privateKey))
  assert.equal(await (await start()).version(), undefined)
})

test('an application gets the newest version it can run', async t => {
  const { publish, start } = await setup(t)
  await publish('1.1.0'); await publish('1.2.0', {}, { app: '0.3.0' }); await publish('1.3.0', {}, { permissions: ['telepathy'] })
  assert.equal(await (await start('0.2.0')).refresh(), '1.1.0')
  const old = await start('0.0.9')
  assert.equal(await old.refresh(), undefined)
  assert.equal((await old.offer()).unavailable, 'update')
})

test('a version that wants more waits for the user, and an older one can be used meanwhile', async t => {
  const { publish, start } = await setup(t)
  let app = await start()
  await publish('1.1.0'); await publish('1.2.0', { permissions: ['project:read'] })
  assert.equal(await app.refresh(), '1.1.0')
  assert.deepEqual((await app.plugin())!.update, { version: '1.2.0', permissions: ['project:read'] })
  await assert.rejects(app.call('plugins:update', 'builtin:demo', []), /权限已变化/)
  const list = await app.call('plugins:update', 'builtin:demo', ['project:read'])
  const plugin = list.find((p: PluginInfo) => p.id === 'demo')
  assert.deepEqual([plugin.manifest.version, plugin.update, plugin.permissions], ['1.2.0', undefined, ['project:read']])
  await assert.rejects(app.call('plugins:update', 'builtin:demo', ['project:read']), /没有等待确认/)
  await app.service.dispose()
  app = await start()
  assert.equal(await app.version(), '1.2.0', 'asked once')
  await publish('1.3.0', { permissions: ['project:read'] })
  assert.equal(await app.refresh(), '1.3.0')
})

test('publishing refuses a version again, and the same files give the same archive', async t => {
  const { publish, release, current } = await setup(t)
  const first = await release('1.1.0'), again = await release('1.1.0')
  assert.equal(first.sha256, again.sha256)
  await publish('1.1.0')
  assert.equal(withRelease(current(), 'demo', again), current())
  assert.throws(() => withRelease(current(), 'demo', { ...again, content: 'c'.repeat(64) }), /Raise the version/)
  assert.throws(() => withRelease(current(), 'demo', { ...again, version: '1.0.5' }), /Raise the version/)
})
