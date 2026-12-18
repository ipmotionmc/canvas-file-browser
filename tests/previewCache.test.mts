import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { PreviewCache } from '../src/renderer/src/sources/previewCache.ts'
import type { Entry } from '../src/core/types.ts'

const entry: Entry = { id:'one', name:'frame.png', path:'/frame.png', kind:'file', fileType:'image', mtime:1, size:4096 }

test('views coalesce equal levels, invalidate replaced files and evict by compressed bytes', async () => {
  const calls: number[] = []
  const cache = new PreviewCache(async (_, edge) => {
    calls.push(edge)
    return new Blob(['abc'])
  }, 6)
  const [first, same] = await Promise.all([cache.get(entry, 300), cache.get({ ...entry }, 320)])
  assert.equal(first, same)
  await cache.get(entry, 128)
  assert.equal(await cache.get(entry, 200), first)
  await cache.get({ ...entry, mtime: 2 }, 200)
  assert.equal(await cache.get(entry, 320), first)
  await cache.get(entry, 128)
  await cache.get({ ...entry, id: 'replacement' }, 128)
  assert.deepEqual(calls, [320, 128, 320, 128, 128])
})

test('skips scrolled-away rows, retains shared callers and releases slots after errors', async () => {
  const calls: string[] = []
  const cache = new PreviewCache(async file => {
    calls.push(file.id)
    await tick()
    if (file.id === 'fail') throw Error('transient')
    return new Blob(['ok'])
  })
  const controller = new AbortController()
  const batch = Array.from({ length: 8 }, (_, i) => cache.get({ ...entry, id: String(i) }, 128, controller.signal))
  assert.equal(calls.length, 6)
  const shared = cache.get({ ...entry, id: '7' }, 128)
  controller.abort()
  assert.equal((await Promise.all(batch))[6], null)
  assert.equal((await shared)?.size, 2)
  assert.deepEqual(calls, ['0','1','2','3','4','5','7'])
  for (let i = 0; i < 2; i++) await assert.rejects(cache.get({ ...entry, id:'fail' }, 320))
  assert.equal(calls.length, 9)
})

test('old workspaces keep browser previews, a busy modern server never triggers a downgrade', async t => {
  const { cloud } = await import('../src/renderer/src/sources/cloud.ts')
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let available = false, requests = 0
  globalThis.fetch = async input => {
    if (input === '/api/root')
      return Response.json(entry, { headers: available ? { 'X-Workspace-Thumbnails': '1' } : {} })
    requests++
    return new Response(null, { status: 503 })
  }
  const read = () => cloud.thumb(entry.path, entry.mtime, entry.size, 320, 'image', entry.id)
  await cloud.root()
  assert.equal(cloud.remoteThumbnails, false)
  assert.equal(await read(), null)
  assert.equal(requests, 0)
  available = true
  await cloud.root()
  await assert.rejects(read())
  assert.equal(cloud.remoteThumbnails, true)
  assert.equal(requests, 1)
})
