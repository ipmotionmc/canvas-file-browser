import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { workspaceService } from '../services/workspace/server.ts'
import { CLOUD_ROOT as root, cloudUrl } from '../src/core/cloud.ts'
import { webAddress } from '../src/core/browser.ts'
import { emptyLayout } from '../src/core/directoryLayout.ts'
import { planWorkbench, HEAD, PAD, W0, H0 } from '../src/renderer/src/canvas/layout.ts'

test('browser tab only accepts web addresses without embedded credentials', () => {
  for (const url of [
    'file:///tmp/file',
    'cfb://local/',
    'javascript:void(0)',
    'data:text/plain,ok',
    'https://user:secret@example.org/',
  ])
    assert.equal(webAddress(url), null)
  assert.equal(webAddress('https://example.org'), 'https://example.org/')
})

test('workbench presets respect folder bounds and separate every pair of entries', () => {
  const map = planWorkbench(3, true, 'map')!.cells
  const portrait = map[1]
  const column = planWorkbench(2, false, 'portrait')!.cells
  assert.ok(column[1].y + column[1].h <= (portrait.h / portrait.w) * W0 - PAD)
  assert.ok(map[0].x + map[0].w < portrait.x && map[0].y + map[0].h < map[2].y)
  for (const directories of [true, false]) {
    for (let count = 1; count <= (directories ? 3 : 6); count++) {
      const { cells } = planWorkbench(count, directories)!
      assert.equal(cells.length, count)
      for (const [i, a] of cells.entries()) {
        assert.ok(a.x >= PAD && a.y >= HEAD && a.x + a.w <= W0 - PAD && a.y + a.h <= H0 - PAD)
        for (const b of cells.slice(i + 1))
          assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
      }
    }
  }
})

test('passwordless browser preview is opt-in and restricted to the local origin', async (t) => {
  const options = { file: ':memory:', accounts: {}, publicDir: tmpdir() }
  assert.throws(() => workspaceService(options))
  const server = workspaceService({ ...options, local: true })
  t.after(() => {
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const request = (origin: string) =>
    fetch(base + '/api/session', {
      method: 'POST',
      headers: { 'X-Workspace': '1', origin },
    })
  assert.deepEqual(await (await request(base)).json(), { id: 'preview', local: true })
  assert.equal((await request('https://example.org')).status, 403)
})

test('workspace HTTP engine enforces isolation, layout revisions and persistent virtual files', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'cfb-workspace-'))
  const accounts = { alice: 'alice-test-key-1234', bob: 'bob-test-key-5678' }
  const start = async () => {
    const server = workspaceService({ file: join(tmp, 'test.db'), publicDir: tmp, accounts })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const base = 'http://127.0.0.1:' + addr.port
    const invoke = (cookie: string, op: string, body: string) =>
      fetch(base + '/api/' + op, {
        method: 'POST',
        headers: { cookie, 'X-Workspace': '1' },
        body,
      })
    const login = async (secret: string) => {
      const response = await invoke('', 'login', secret)
      assert.equal(response.status, 200)
      const cookie = response.headers.get('set-cookie')!.split(';')[0]
      return {
        call: async (op: string, ...args: unknown[]) => {
          const res = await invoke(cookie, op, JSON.stringify(args))
          const result = await res.json()
          if (!res.ok) throw Error(result.error)
          return result
        },
        upload: (dir: string, name: string, text: string) =>
          invoke(cookie, 'upload?' + new URLSearchParams({ dir, name }), text),
        read: (path: string, range?: string) =>
          fetch(base + cloudUrl(path), { headers: { cookie, ...(range ? { range } : {}) } }),
      }
    }
    return {
      login,
      invoke,
      base,
      stop: async () => {
        server.close()
        await once(server, 'close')
      },
    }
  }
  let service = await start()
  t.after(async () => {
    await service.stop()
    await rm(tmp, { force: true, recursive: true })
  })
  assert.equal((await service.invoke('', 'list', '[]')).status, 401)
  assert.equal((await service.invoke('', 'login', 'incorrect')).status, 401)
  assert.equal((await fetch(service.base + '/api/login', { method: 'POST' })).status, 403)
  const a = await service.login(accounts.alice)
  const b = await service.login(accounts.bob)
  assert.equal((await a.call('root')).path, root)
  assert.deepEqual(await b.call('list', root), [])
  const beforeChat = await a.call('version')
  const chat = await a.call('saveMessage', null, '评论分析\n整理近期的留言')
  const other = await a.call('saveMessage', null, '短片策划')
  assert.equal(chat.title, '评论分析')
  assert.equal((await a.call('saveMessage', chat.id, '按主题归类')).title, chat.title)
  assert.deepEqual(
    (await a.call('conversations')).map((s: { id: string }) => s.id),
    [chat.id, other.id]
  )
  assert.deepEqual(await b.call('conversations'), [])
  assert.deepEqual(await b.call('messages', chat.id), [])
  await assert.rejects(b.call('saveMessage', chat.id, '越权消息'), /未找到会话/)
  await assert.rejects(a.call('saveMessage', null, '  '), /会话内容无效/)
  assert.equal(await a.call('version'), beforeChat)
  assert.deepEqual(await a.call('list', root), [])
  await assert.rejects(a.call('list', root + '/../etc'))
  await assert.rejects(a.call('mkdir', root, '../../escape'))
  await assert.rejects(a.call('trash', root))
  assert.equal((await a.upload(root, 'layout.json', '{}')).status, 400)
  const folder = (await a.call('mkdir', root, '素材')).path
  const path = folder + '/分镜.csv'
  const body = 'id,title\n1,scene\n'
  assert.equal((await a.upload(folder, '分镜.csv', body)).status, 201)
  assert.equal((await a.call('list', root))[0].childCount, 1)
  assert.equal((await a.call('readCsv', path)).data.rows[0][1], 'scene')
  const range = await a.read(path, 'bytes=3-7')
  assert.equal(range.status, 206)
  assert.equal(await range.text(), 'title')
  assert.equal((await a.read(path, 'bytes=99-')).status, 416)
  assert.equal((await b.read(path)).status, 404)
  assert.deepEqual(await b.call('list', root), [])
  await assert.rejects(b.call('rename', path, 'new.csv'))
  await a.call('addNote', path, '一条笔记')
  const write = { path: folder, document: emptyLayout(), expectedRevision: null }
  const save = await a.call('saveLayouts', [write])
  const revision = save.snapshots[0].snapshot.revision
  assert.ok(revision)
  await assert.rejects(a.call('saveLayouts', [{ ...write, path: root }, write]), /布局已变化/)
  assert.equal((await a.call('readLayout', root)).revision, null)
  assert.equal((await b.call('readLayout', root)).revision, null)
  await assert.rejects(a.call('move', folder, folder))
  const renamed = (await a.call('rename', folder, '项目')).path
  const renamedFile = renamed + '/分镜.csv'
  assert.equal((await a.call('notes', renamedFile))[0].text, '一条笔记')
  const copy = (await a.call('paste', renamedFile, root, 'copy')).completed[0].path
  assert.equal(await (await a.read(copy)).text(), body)
  await a.call('trash', renamed)
  const [removed] = await a.call('removed')
  assert.equal((await a.read(renamedFile)).status, 404)
  await assert.rejects(b.call('restore', removed.id))
  await a.call('restore', removed.id)
  assert.equal(await (await a.read(renamedFile)).text(), body)
  await b.call('logout')
  await assert.rejects(b.call('root'))
  await service.stop()
  service = await start()
  const again = await service.login(accounts.alice)
  assert.deepEqual(
    (await again.call('messages', chat.id)).map((m: { text: string }) => m.text),
    ['评论分析\n整理近期的留言', '按主题归类']
  )
  assert.equal((await again.call('conversations'))[0].title, chat.title)
  assert.equal((await again.call('readLayout', renamed)).revision, revision)
  assert.equal(await (await again.read(renamedFile)).text(), body)
})
