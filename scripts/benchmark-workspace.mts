// Disposable SQLite database, no media services, no existing accounts or workspace data.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, Storage } from '../services/workspace/storage.ts'
import { workspaceService } from '../services/workspace/server.ts'
import { CLOUD_ROOT as root } from '../src/core/cloud.ts'
import { readDirectoryStream } from '../src/renderer/src/sources/directoryStream.ts'

const users = process.argv.includes('--million') ? 21 : 1
const count = 49_000
const tmp = await mkdtemp(join(tmpdir(), 'workspace-benchmark-'))
const file = join(tmp, 'bench.db')
const accounts = Object.fromEntries(Array.from({ length: users }, (_, i) => ['user' + i, randomUUID()]))
const db = openStore(file)
const folder = root + '/素材'
const deep = root + '/d'.repeat(90)
let server: ReturnType<typeof workspaceService> | undefined

function report(label: string, samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b)
  const quantile = (q: number) => sorted[Math.ceil(sorted.length * q) - 1].toFixed(2)
  console.log(label, 'n=' + samples.length, 'median=' + quantile(.5) + 'ms', 'p95=' + quantile(.95) + 'ms')
}

try {
  db.function('fixture_id', () => randomUUID())
  const insert = db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i+1<?)
    INSERT INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime,content)
    SELECT ?,fixture_id(),?,printf('photo%05d.jpg',i),14,'file',?,x'' FROM seq`)
  for (const tenant of Object.keys(accounts)) {
    const store = new Storage(db, tenant)
    store.mkdir(root, '素材')
    store.mkdir(root, '分层')
    let dir = root
    for (let level = 0; level < 90; level++) {
      store.mkdir(dir, 'd')
      dir += '/d'
    }
    store.upload(dir, 'end.jpg', Buffer.alloc(0))
    insert.run(count, tenant, store.resolve(folder).entry!.id, Date.now())
    assert.equal(store.resolve(folder).entry?.childCount, count)
  }
  console.log(users, 'accounts,', count * users, 'empty photos')
  server = workspaceService({ file, accounts, publicDir: tmp })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const url = 'http://127.0.0.1:' + addr.port + '/api/'
  const clients = await Promise.all(Object.values(accounts).map(async key => {
    const headers = { 'X-Workspace': '1' }
    const login = await fetch(url + 'login', { method: 'POST', headers, body: key })
    assert.equal(login.status, 200)
    await login.text()
    const cookie = login.headers.get('set-cookie')!.split(';')[0]
    return async (op: string, ...args: unknown[]) => {
      const result = await fetch(url + op, {
        method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(args),
      })
      assert.equal(result.status, 200)
      return result
    }
  }))
  async function measure(label: string, fn: (client: typeof clients[number]) => Promise<void>, parallel = 1, rounds = 10) {
    const times: number[] = []
    for (let i = 0; i <= rounds; i++) {
      await Promise.all(clients.slice(0, parallel).map(async client => {
        const start = performance.now()
        await fn(client)
        if (i > 0) times.push(performance.now() - start)
      }))
    }
    report(label, times)
  }
  const indexes = new Map<typeof clients[number], import('../src/core/canvasDirectory').CanvasIndex>()
  await measure('canvas overview', async client => {
    const view = await (await client('canvasOverview', folder, 'Asia/Singapore')).json()
    assert.equal(view.index.buckets.length, 245)
    indexes.set(client, view.index)
  }, users)
  console.log('overview bytes (JSON)', Buffer.byteLength(JSON.stringify(
    await (await clients[0]('canvasOverview', folder, 'Asia/Singapore')).json())))
  await measure('canvas last group', async client => {
    const index = indexes.get(client)!
    const response = await client('canvasFiles', folder, index.directory, index.version, index.buckets.at(-1))
    const entries = await response.json()
    assert.equal(entries.length, 200)
    assert.equal(entries.at(-1).name, 'photo48999.jpg')
  }, users)
  await measure('first 512', async client => {
    const page = await (await client('listPage', folder)).json()
    assert.equal(page.items.length, 512)
    assert.equal(page.total, count)
  }, users)
  await measure('prefix 50', async client => {
    const result = await (await client('complete', folder + '/photo0')).json()
    assert.equal(result.items.length, 50)
  }, users)
  await measure('90 levels', async client => {
    const branch = await (await client('readBranch', root, deep + '/end.jpg')).json()
    assert.equal(branch.length, 91)
  }, users)
  const first: number[] = []
  await measure('one complete stream', async client => {
    const start = performance.now()
    const response = await client('listStream', folder)
    const items = await readDirectoryStream(response.body!, () => first.push(performance.now() - start))
    assert.equal(items?.length, count)
  }, 1, 5)
  report('first streamed page', first.slice(1))
  const store = new Storage(db, 'user0')
  let location = folder
  await measure('move subtree (storage)', async () => {
    const result = store.move(location, location === folder ? root + '/分层' : root)
    assert.ok(result.ok)
    location = result.path
  })
} finally {
  if (server?.listening) {
    server.close()
    await once(server, 'close')
  }
  db.close()
  await rm(tmp, { recursive: true, force: true })
}
