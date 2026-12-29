import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { localServer } from '../src/server/server.ts'
import { Workspace } from '../src/main/workspace.ts'
import { claimWorkspace } from '../src/main/workspaceLock.ts'
import { createMediaService } from '../src/main/media/bootstrap.ts'
import { createDesktopApi } from '../src/preload/api.ts'

test('the browser edition serves real project files and agents only to the holder of the startup link', async t => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-web-')))
  const root = join(base, 'project'), other = join(base, 'other'), userData = join(base, 'data'), publicDir = join(base, 'public')
  for (const dir of [root, other, userData, publicDir, join(root, '.canvas')]) await fs.mkdir(dir)
  await fs.writeFile(join(publicDir, 'web.html'), 'page')
  await fs.writeFile(join(root, 'clip 1.mp4'), '0123456789')
  await fs.writeFile(join(root, 'page.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')
  await fs.writeFile(join(root, '.canvas', 'private.json'), '{}')
  await fs.writeFile(join(other, 'secret.txt'), 'secret')
  await fs.writeFile(join(userData, 'config.json'), JSON.stringify({ root }))
  let workspace: Workspace
  const local = localServer({ publicDir, platform: 'darwin', serve: (...args) => workspace.serve(...args), pluginOpen: token => workspace.plugins.isOpen(token) })
  workspace = new Workspace({
    userData, registry: local.registry, broadcast: local.broadcast, assets: '/api/asset/',
    clipboard: { read: async () => ({ paths: [], token: null }), write: async () => {}, clear: async () => {} },
    trash: async () => { throw Error('client only') }, thumbnail: async () => new Uint8Array([1, 2, 3]),
    media: observe => createMediaService(userData, observe, { credentials: {}, protectedPaths: [] }),
  })
  await workspace.start()
  await local.listen(0)
  const port = (local.server.address() as { port: number }).port, url = 'http://127.0.0.1:' + port
  t.after(async () => { local.close(); await workspace.dispose(); await fs.rm(base, { recursive: true, force: true }) })

  assert.equal((await fetch(url + '/api/session')).status, 401)
  assert.equal((await fetch(url + '/?key=wrong', { redirect: 'manual' })).headers.get('set-cookie'), null)
  const login = await fetch(url + '/?key=' + local.key, { redirect: 'manual' })
  assert.equal(login.headers.get('location'), '/')
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  assert.match(login.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/)
  assert.deepEqual(await (await fetch(url + '/api/session', { headers: { cookie } })).json(), { platform: 'darwin' })
  const status = (headers: Record<string, string>) => new Promise<number>((ok, fail) =>
    request(url + '/api/session', { headers: { cookie, ...headers } }, res => { res.resume(); ok(res.statusCode!) }).on('error', fail).end())
  assert.equal(await status({ host: 'evil.test:' + port }), 403)
  assert.equal(await status({ origin: 'http://127.0.0.1:1' }), 403)
  assert.equal((await fetch(url + '/assets/..%2f..%2fdata%2fconfig.json')).status, 404)
  // The second port is only there to give a plugin page an origin of its own.
  assert.notEqual(local.pageOrigin(), url)
  for (const path of ['/', '/api/session', '/?key=' + local.key]) assert.equal((await fetch(local.pageOrigin() + path, { headers: { cookie }, redirect: 'manual' })).status, 404, path)
  assert.match((await fetch(url + '/')).headers.get('content-security-policy') ?? '', new RegExp("frame-src 'self' " + local.pageOrigin()))

  const client = randomUUID()
  const invoke = async (channel: string, ...args: unknown[]) => {
    while (args.length && args.at(-1) === undefined) args.pop()
    const res = await fetch(url + '/api/call/' + encodeURIComponent(channel), {
      method: 'POST', headers: { cookie, 'x-client': client, 'content-type': 'application/json' }, body: JSON.stringify(args) })
    if (res.status === 204) return
    if (res.headers.get('content-type') === 'application/octet-stream') return new Uint8Array(await res.arrayBuffer())
    const value = await res.json()
    if (!res.ok) throw Error(value.error)
    return value
  }
  assert.equal((await fetch(url + '/api/call/fs%3Aroot', { method: 'POST', headers: { cookie, 'x-client': client, 'content-type': 'text/plain' }, body: '[]' })).status, 404)
  const api = createDesktopApi({ invoke, send() {}, on() {}, removeListener() {} }, { platform: 'darwin', shell: 'browser', assets: '/api/asset/' })
  const events = await fetch(url + '/api/events?client=' + client, { headers: { cookie } })
  const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader()
  let received = ''
  const until = async (text: string) => { while (!received.includes(text)) { const part = await reader.read(); if (part.done) assert.fail(received); received += part.value } }
  await until('host:hello')

  assert.equal((await api.root())?.path, root)
  assert.deepEqual((await api.list(root)).map(e => e.name).sort(), ['clip 1.mp4', 'page.svg'])
  await assert.rejects(api.list(other), /不在当前根目录/)
  assert.deepEqual([...(await api.thumb(join(root, 'page.svg'), 1, 1, 128, 'image'))!], [1, 2, 3])
  const session = await api.agent.create('claude', root)
  await until(session.id)
  assert.equal((await api.agent.snapshot()).sessions.length, 1)
  await assert.rejects(api.pickRoot(), /客户端/)
  await assert.rejects(api.agent.setup('login'), /codex login/)
  assert.deepEqual(await api.trash(join(root, 'clip 1.mp4')).then(r => r.ok), false)
  assert.ok((await fs.stat(join(root, 'clip 1.mp4'))).isFile())
  await api.watchDirectories(root, [root])
  await fs.writeFile(join(root, 'new.md'), 'x')
  await until('fs:changed')

  const asset = (path: string, headers = {}) => fetch(url + '/api/asset/local/' + encodeURIComponent(path), { headers: { cookie, ...headers } })
  const part = await asset(join(root, 'clip 1.mp4'), { range: 'bytes=2-4' })
  assert.equal(part.status, 206)
  assert.equal(await part.text(), '234')
  const svg = await asset(join(root, 'page.svg'))
  assert.match(svg.headers.get('content-security-policy')!, /sandbox/)
  assert.equal(svg.headers.get('access-control-allow-origin'), null)
  for (const path of [join(other, 'secret.txt'), join(root, '../other/secret.txt'), join(root, '.canvas/private.json')])
    assert.equal((await asset(path)).status, 403)
  assert.equal((await fetch(url + '/api/asset/local/' + encodeURIComponent(join(root, 'page.svg')))).status, 401)
  await reader.cancel()
})

test('one workspace has one writer, and a stale marker does not block the next start', async t => {
  const base = await fs.mkdtemp(join(tmpdir(), 'bohu-lock-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const first = await claimWorkspace(base, { kind: 'browser', url: 'http://127.0.0.1:1' })
  assert.ok('release' in first)
  assert.deepEqual(await claimWorkspace(base, { kind: 'electron' }), { holder: { kind: 'browser', url: 'http://127.0.0.1:1' } })
  first.release()
  const second = await claimWorkspace(base, { kind: 'electron' })
  assert.ok('release' in second)
  second.release()
})
