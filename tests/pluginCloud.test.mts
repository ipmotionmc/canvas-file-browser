import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { PluginInfo } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { parseCatalog, pluginPublicKey, verifyCatalog, type PluginCatalog, type PluginRelease } from '../src/main/plugins/catalog.ts'
import { PluginCloud } from '../src/main/plugins/cloud.ts'
import { PluginService } from '../src/main/plugins/service.ts'
import { contents } from '../src/main/plugins/store.ts'
import { pack, withoutRelease, withRelease } from '../scripts/release/pluginPackage.mjs'
import { releasePublicKey } from '../src/main/updates/releaseKey.ts'

const keys = generateKeyPairSync('ed25519'), publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const signed = (list: object, key = keys.privateKey) => JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), key).toString('base64') })
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const files = (version: string, more: object = {}, text = version) => ({
  'plugin.json': JSON.stringify({ id: 'demo', name: '示例', version, api: 1, views: [{ id: 'main', title: '示例', entry: 'ui/index.html', files: ['*.demo'], bare: true }], ...more }),
  'ui/index.html': '<p>' + text + '</p>', ['ui/' + 'long-folder-name/'.repeat(6) + 'a.txt']: 'long',
})

/** An application with one plugin of its own, and a CDN beside it. */
async function setup(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-cloud-')))
  const root = join(base, '项目'), userData = join(base, 'data'), builtin = join(base, 'app')
  const put = async (dir: string, all: Record<string, string>) => { for (const [path, text] of Object.entries(all)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
  await put(root, { 'a.demo': 'hello' }); await put(join(builtin, 'demo'), files('1.0.0'))
  const served = new Map<string, Buffer | string>(), asked: string[] = []
  const server = createServer((req, res) => {
    const name = req.url!.split('?')[0].slice(1), body = served.get(name)
    asked.push(name)
    if (body === undefined) { res.writeHead(404); res.end() } else res.end(body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/'
  let list: PluginCatalog | undefined, count = 0
  const release = async (version: string, more: object = {}, patch: Partial<PluginRelease> = {}, text?: string) => {
    const dir = join(base, 'build-' + count++)
    await put(dir, files(version, more, text))
    const archive: Buffer = pack(dir, 'demo')
    served.set('demo/' + version + '.tgz', archive)
    return { version, app: '0.1.0', size: archive.length, sha256: sha(archive), content: (await contents(dir)).digest, permissions: (more as { permissions?: string[] }).permissions ?? [], ...patch }
  }
  const announce = (next: PluginCatalog) => { list = next; served.set('index.json', signed(next)) }
  const publish = async (...args: Parameters<typeof release>) => announce(withRelease(list, 'demo', await release(...args)))
  const window = (id: string): Caller & { events: unknown[][] } => { const events: unknown[][] = []; return { id, events, send: (...args) => { events.push(args) }, onClose: () => {} } as never }
  const me = window('1')
  const running: PluginService[] = []
  const start = async (app = '0.2.0', cloud = true) => {
    const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), sent: unknown[][] = []
    const service = new PluginService({ userData, builtin, pages: (token) => 'cfb://plugin/' + token + '/', root: () => root, broadcast: (...args) => { sent.push(args) }, ...(cloud && { cloud: { app, publicKey, origin } }) })
    running.push(service)
    await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
    const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args))
    const refresh = async () => { await (service as unknown as { cloud: PluginCloud }).cloud.refresh(); return version() }
    const plugin = async (): Promise<PluginInfo> => (await call('plugins:list')).find((p: PluginInfo) => p.id === 'demo')
    const version = async () => (await plugin()).manifest!.version
    const shown = async (token: string) => { const rest = token + '/ui/ui/index.html'; return (await service.serve(new Request('cfb://plugin/' + rest), rest)).text() }
    return { service, call, sent, shown, refresh, plugin, version, open: () => call('plugins:open', 'builtin:demo', 'main', join(root, 'a.demo')) }
  }
  t.after(async () => { for (const s of running) await s.dispose(); server.close(); await fs.rm(base, { recursive: true, force: true }) })
  return { userData, folder: join(userData, 'plugin-runtime/cloud'), served, asked, publish, release, announce, start, current: () => list!, put }
}

test('the list of plugins has a key of its own, and the application carries the public one', async () => {
  assert.equal(pluginPublicKey, await fs.readFile(new URL('../scripts/release/plugins-public.pem', import.meta.url), 'utf8'))
  assert.notEqual(pluginPublicKey, releasePublicKey)
})

test('a list counts only when it is signed and names plain versions in order', () => {
  const release = { version: '1.1.0', app: '0.1.0', size: 10, sha256: 'a'.repeat(64), content: 'b'.repeat(64), permissions: [] }
  const list = (patch: object = {}, more: object[] = []) => ({ kind: 'bohu-plugins', serial: 1, plugins: { demo: [{ ...release, ...patch }, ...more] } })
  assert.equal(verifyCatalog(JSON.parse(signed(list())), publicKey).plugins.demo[0].version, '1.1.0')
  assert.throws(() => verifyCatalog({ ...JSON.parse(signed(list())), serial: 9 }, publicKey), /signature/)
  assert.throws(() => verifyCatalog(JSON.parse(signed(list(), generateKeyPairSync('ed25519').privateKey)), publicKey), /signature/)
  // Added later, unknown here: still covered by the signature and otherwise ignored.
  assert.ok(verifyCatalog(JSON.parse(signed({ ...list(), more: 1 })), publicKey))
  for (const bad of [{ ...list(), kind: 'bohu-runtime' }, { ...list(), serial: 0 }, { ...list(), plugins: { '../x': [release] } }, list({ version: '../1' }), list({ version: '1.1' }), list({ size: 2 ** 30 }), list({ sha256: 'x' }), list({}, [release]), list({}, [{ ...release, version: '1.2.0' }])])
    assert.throws(() => parseCatalog(bad), /Invalid plugin list/, JSON.stringify(bad).slice(0, 90))
})

test('a new version arrives by itself, survives a restart and keeps the trust of the copy it replaces', async t => {
  const { publish, start, asked, folder } = await setup(t)
  let app = await start()
  assert.equal(await app.refresh(), '1.0.0', 'nothing published')
  await publish('1.0.0', {}, {}, 'same version')
  assert.equal(await app.refresh(), '1.0.0')
  assert.ok(!asked.some((a) => a.endsWith('.tgz')), 'the copy in the application is already this version')
  await app.call('plugins:enable', 'builtin:demo', false)
  await publish('1.1.0')
  assert.equal(await app.refresh(), '1.1.0')
  assert.deepEqual(app.sent.filter(([name]) => name === 'plugins:changed').at(-1), ['plugins:changed', ['builtin:demo']])
  assert.equal((await app.plugin()).state, 'off', 'still off')
  await app.call('plugins:enable', 'builtin:demo', true)
  const page = await app.open()
  assert.deepEqual([page.bare, page.key], [true, 'builtin:demo'])
  assert.match(await app.shown(page.token), /1\.1\.0/)
  assert.deepEqual((await fs.readdir(join(folder, 'demo'))).sort(), ['1.1.0'], 'no download is left behind')
  await app.service.dispose()
  const before = asked.length
  app = await start()
  assert.equal(await app.version(), '1.1.0')
  assert.equal(asked.length, before, 'a start waits for no server')
  assert.equal(await (await start('0.2.0', false)).version(), '1.0.0', 'without the cloud nothing changes')
})

test('an open page keeps its version until it is closed', async t => {
  const { publish, start } = await setup(t), app = await start()
  const page = await app.open()
  await publish('1.1.0')
  assert.equal(await app.refresh(), '1.0.0')
  assert.equal(app.sent.filter(([name]) => name === 'plugins:changed').length, 1, 'only the first list')
  assert.match(await app.shown(page.token), /1\.0\.0/)
  // Closing and opening at once, as reloading does, already gets the new one.
  const [, next] = await Promise.all([app.call('plugins:close', page.token), app.open()])
  assert.match(await app.shown(next.token), /1\.1\.0/)
  assert.equal(await app.version(), '1.1.0')
})

test('a version taken back is left again, also for one that is not here yet', async t => {
  const { publish, announce, current, start, folder } = await setup(t)
  let app = await start()
  await publish('1.1.0'); await app.refresh(); await publish('1.2.0')
  assert.equal(await app.refresh(), '1.2.0')
  announce(withoutRelease(current(), 'demo', '1.2.0'))
  assert.equal(await app.refresh(), '1.1.0')
  // Only what is used stays after a restart.
  await app.service.dispose(); app = await start(); await wait(50)
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.1.0'])
  announce(withoutRelease(current(), 'demo', '1.1.0'))
  assert.equal(await app.refresh(), '1.0.0')
  assert.throws(() => withoutRelease(current(), 'demo', '9.9.9'), /not published/)
})

test('nothing but the exact published files ever runs', async t => {
  const { publish, release, announce, current, start, served, folder, asked } = await setup(t)
  t.mock.method(console, 'warn', () => {})
  let app = await start()
  // Another key, an older list, a damaged archive, files that differ from the list, a manifest that asks for more than the list says.
  await publish('1.1.0')
  const good = served.get('index.json')!, archive = served.get('demo/1.1.0.tgz') as Buffer
  served.set('index.json', signed(current(), generateKeyPairSync('ed25519').privateKey))
  assert.equal(await app.refresh(), '1.0.0')
  served.set('index.json', good)
  served.set('demo/1.1.0.tgz', Buffer.alloc(archive.length, 1))
  assert.equal(await app.refresh(), '1.0.0')
  served.set('demo/1.1.0.tgz', archive)
  assert.equal(await app.refresh(), '1.1.0', 'a damaged download is tried again')
  for (const [version, more, patch] of [['1.2.0', {}, { content: '0'.repeat(64) }], ['1.3.0', { permissions: ['network'] }, { permissions: [] }], ['1.4.0', { api: 2 }, {}], ['1.5.0', { id: 'other' }, {}]] as const) {
    await publish(version, more, patch as object)
    assert.equal(await app.refresh(), '1.1.0', version)
    const before = asked.length
    await app.refresh()
    assert.ok(!asked.slice(before).some((a) => a.endsWith('.tgz')), 'not downloaded again')
  }
  assert.deepEqual(await fs.readdir(join(folder, 'demo')), ['1.1.0'])
  // Changed on this computer: the copy in the application takes over, and the real one is fetched again.
  await app.service.dispose()
  announce({ ...current(), serial: current().serial + 1, plugins: { demo: [await release('1.1.0')] } })
  await fs.writeFile(join(folder, 'demo/1.1.0/ui/index.html'), '<p>changed</p>')
  app = await start()
  assert.equal(await app.version(), '1.0.0')
  assert.equal(await app.refresh(), '1.1.0')
  // A list that was tampered with is as good as none.
  await app.service.dispose()
  await fs.writeFile(join(folder, 'index.json'), signed(current(), generateKeyPairSync('ed25519').privateKey))
  assert.equal(await (await start()).version(), '1.0.0')
})

test('an application gets the newest version it can run', async t => {
  const { publish, start } = await setup(t)
  await publish('1.1.0'); await publish('1.2.0', {}, { app: '0.3.0' }); await publish('1.3.0', {}, { permissions: ['telepathy'] })
  assert.equal(await (await start('0.2.0')).refresh(), '1.1.0')
})

test('a version that wants more waits for the user, and an older one can be used meanwhile', async t => {
  const { publish, start } = await setup(t)
  let app = await start()
  await publish('1.1.0'); await publish('1.2.0', { permissions: ['project:read'] })
  assert.equal(await app.refresh(), '1.1.0')
  assert.deepEqual((await app.plugin()).update, { version: '1.2.0', permissions: ['project:read'] })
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
