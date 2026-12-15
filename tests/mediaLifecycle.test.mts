import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { HiresStore, ThumbStore } from '../src/renderer/src/canvas/media.ts'
import type { Entry, FileSource } from '../src/core/types.ts'

const entries: Entry[] = Array.from({ length: 14 }, (_, i) => ({ id: String(i), path: `/test/${i}.tiff`, name: `${i}.tiff`, kind: 'file', fileType: 'image', size: 1, mtime: 1 }))
function pendingSource() {
  const requests: ((blob: Blob | null) => void)[] = []
  const source: FileSource = { root: async () => null, list: async () => [], contentUrl: e => e.path,
    thumbnail: () => new Promise(resolve => requests.push(resolve)) }
  return { source, requests }
}

test('large-image eviction, decode failures and disposal release URLs, including late completions', async t => {
  const originalImage = globalThis.Image, originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL
  const images: FakeImage[] = [], created: string[] = [], revoked: string[] = []
  class FakeImage {
    src = ''; complete = true; naturalWidth = 200; onerror: (() => void) | null = null
    constructor() { images.push(this) }
    removeAttribute() { this.src = '' }
  }
  globalThis.Image = FakeImage as unknown as typeof Image
  URL.createObjectURL = () => { const url = `blob:${created.length}`; created.push(url); return url }
  URL.revokeObjectURL = url => { revoked.push(url) }
  t.after(() => { globalThis.Image = originalImage; URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke })
  const { source, requests } = pendingSource(), store = new HiresStore(source)
  for (const entry of entries.slice(0, 13)) store.get(entry)
  requests[0](new Blob(['evicted'])); await tick()
  assert.equal(images[0].src, '', 'an evicted request must not restart decoding')
  assert.deepEqual(revoked, ['blob:0'])
  requests[1](new Blob(['invalid'])); await tick()
  images[1].onerror!()
  assert.equal(images[1].src, '')
  assert.ok(revoked.includes('blob:1'), 'decode failure releases its URL')
  store.get(entries[1]); assert.equal(requests.length, 13, 'failed decoding is not retried every frame')
  requests[2](new Blob(['loaded'])); await tick()
  assert.ok(store.get(entries[2]))
  store.dispose()
  assert.equal(images[2].src, '')
  for (const complete of requests.slice(3)) complete(new Blob(['late']))
  await tick()
  assert.deepEqual([...revoked].sort(), [...created].sort(), 'each created URL is released exactly once')
  store.get(entries[13]); assert.equal(requests.length, 13)
})

test('clearing thumbnails settles waiting layouts and old completions cannot overwrite a fresh request', async t => {
  const originalBitmap = globalThis.createImageBitmap
  const closed: number[] = []
  let bitmapId = 0
  globalThis.createImageBitmap = (async () => {
    const id = ++bitmapId
    return { width: id * 100, height: 200, close() { closed.push(id) } }
  }) as typeof createImageBitmap
  t.after(() => { globalThis.createImageBitmap = originalBitmap })
  const { source, requests } = pendingSource(), store = new ThumbStore(source)
  const first = store.prepare(entries)
  assert.equal(requests.length, 6)
  store.clear()
  assert.deepEqual(await first, entries.map(() => null))
  const fresh = store.prepare([entries[0]])
  requests[0](new Blob(['stale'])); await tick()
  assert.equal(requests.length, 7, 'fresh work waits for a free slot; total concurrency stays bounded')
  assert.equal(store.size, 0)
  assert.deepEqual(closed, [1])
  requests[6](new Blob(['fresh'])); await tick()
  assert.deepEqual(await fresh, [{ width: 200, height: 200 }])
  requests[1](new Blob(['late'])); await tick()
  assert.equal(store.peek(entries[0])?.width, 200)
  store.dispose()
  requests.slice(2, 6).forEach(resolve => resolve(new Blob(['disposed'])))
  await tick()
  assert.equal(store.size, 0)
  assert.equal(new Set(closed).size, bitmapId)
  assert.equal(closed.length, bitmapId, 'each bitmap is closed once')
  assert.deepEqual(await store.prepare([entries[0]]), [null])
})

test('overview work reserves two slots and a foreground request upgrades a queued thumbnail', async () => {
  const started: string[] = []
  const { source, requests } = pendingSource()
  const read = source.thumbnail
  source.thumbnail = (entry, size) => { started.push(entry.id); return read(entry, size) }
  const store = new ThumbStore(source)
  for (const entry of entries.slice(0, 10)) assert.equal(store.prefetch(entry), true)
  assert.deepEqual(started, ['0', '1', '2', '3'])
  assert.equal(store.prefetch(entries[1]), false)
  assert.equal(store.prefetch(entries[7]), false)
  store.get(entries[9])
  store.get(entries[12])
  store.get(entries[13])
  assert.deepEqual(started, ['0', '1', '2', '3', '9', '12'])
  requests[0](null)
  await tick()
  assert.equal(started.at(-1), '13')
  for (let i = 1; i < requests.length; i++) { requests[i](null); await tick() }
  assert.equal(started.length, 12)
  assert.equal(new Set(started).size, started.length)
  store.dispose()
})

test('an original is not drawable before decode and cache-only lookups never start reads', async t => {
  const original = globalThis.Image
  let complete!: () => void
  class DecodingImage {
    src = ''; complete = true; naturalWidth = 1024
    removeAttribute() { this.src = '' }
    decode() { return new Promise<void>(resolve => { complete = resolve }) }
  }
  globalThis.Image = DecodingImage as unknown as typeof Image
  const { source, requests } = pendingSource(), store = new HiresStore(source)
  t.after(() => { globalThis.Image = original; store.dispose() })
  assert.equal(store.peek(entries[0]), null)
  assert.equal(requests.length, 0)
  store.get(entries[0])
  requests[0](new Blob(['original']))
  await tick()
  assert.equal(store.get(entries[0]), null)
  assert.equal(store.peek(entries[0]), null)
  complete(); await tick()
  assert.equal(store.peek(entries[0])?.naturalWidth, 1024)
  assert.equal(requests.length, 1)
})

test('zoom keeps the last preview through upgrades and never falls back to a remote original on failure', async t => {
  const original = globalThis.createImageBitmap
  const closed: number[] = [], requested: number[] = []
  globalThis.createImageBitmap = (async (blob: Blob) => {
    const width = Number(await blob.text())
    return { width, height: width, close() { closed.push(width) } }
  }) as typeof createImageBitmap
  const entry = { ...entries[0], name: 'large.jpg', size: 8 * 1024 ** 2 }
  let originals = 0
  const store = new ThumbStore({
    root: async () => null, list: async () => [], remoteThumbnails: true,
    contentUrl() { originals++; return '/original' },
    async thumbnail(_, edge) {
      requested.push(edge)
      if (edge === 768) throw Error('busy')
      return new Blob([String(edge)])
    },
  })
  t.after(() => { store.dispose(); globalThis.createImageBitmap = original })
  store.prefetch(entry)
  await tick()
  assert.equal(store.get(entry, 245)?.width, 128)
  assert.equal(store.get(entry, 250)?.width, 128)
  await tick()
  assert.deepEqual(closed, [128])
  assert.equal(store.get(entry, 540)?.width, 320)
  await tick()
  assert.equal(store.get(entry, 660)?.width, 320)
  assert.equal(store.get(entry, 60)?.width, 320)
  assert.deepEqual(requested, [128, 320, 768])
  assert.equal(originals, 0)
  store.dispose()
  assert.deepEqual(closed, [128, 320])
})

test('large decoded previews are evicted by byte budget before reaching the item cap', async t => {
  const original = globalThis.createImageBitmap
  let released = 0
  globalThis.createImageBitmap = (async () => ({ width: 768, height: 768, close() { released++ } })) as typeof createImageBitmap
  const store = new ThumbStore({
    root: async () => null, list: async () => [], contentUrl: () => '',
    thumbnail: async () => new Blob(['thumbnail']),
  })
  t.after(() => { store.dispose(); globalThis.createImageBitmap = original })
  for (let i = 0; i < 50; i++) {
    store.get({ ...entries[0], id: String(i) }, 600)
    await tick()
  }
  assert.equal(store.size, Math.floor(96 * 1024 ** 2 / (768 * 768 * 4)))
  assert.equal(released, 50 - store.size)
  store.dispose()
  assert.equal(released, 50)
})
