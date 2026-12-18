import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { HiresStore, HoverVideo, ThumbStore } from '../src/renderer/src/canvas/media.ts'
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

test('slow reads cannot accumulate thousands of viewport requests and explicit work survives hiding', async () => {
  const { source, requests } = pendingSource()
  const started: string[] = []
  const read = source.thumbnail
  source.thumbnail = (entry, size) => { started.push(entry.id); return read(entry, size) }
  const store = new ThumbStore(source)
  const queue = (store as unknown as { queue: Map<string, unknown> }).queue
  for (let frame = 1; frame <= 50; frame++) {
    store.frame = frame
    for (let i = 0; i < 200; i++) store.get({ ...entries[0], id: String(frame * 200 + i) })
    store.endFrame()
    assert.ok(queue.size <= 96)
  }
  assert.equal(requests.length, 6)
  const explicit = store.prepare([entries[0], entries[0], entries[1]])
  store.frame++
  store.get(entries[3])
  store.endFrame()
  requests[0](null)
  await tick()
  assert.equal(started.at(-1), '3')
  store.endFrame(true)
  assert.equal(queue.size, 0)
  for (let i = 1; i < requests.length; i++) { requests[i](null); await tick() }
  assert.deepEqual(await explicit, [null, null, null])
  assert.deepEqual(started.slice(6), ['3', '0', '1'])
  store.dispose()
})

test('trimming after a pan keeps visible bitmaps, hiding the canvas releases more memory', async t => {
  const original = globalThis.createImageBitmap
  let closed = 0
  globalThis.createImageBitmap = (async () => ({ width: 768, height: 768, close() { closed++ } })) as typeof createImageBitmap
  const store = new ThumbStore({
    root: async () => null, list: async () => [], contentUrl: () => '',
    thumbnail: async () => new Blob(['thumbnail']),
  })
  t.after(() => { store.dispose(); globalThis.createImageBitmap = original })
  const images = Array.from({ length: 24 }, (_, i) => ({ ...entries[0], id: String(i) }))
  for (const item of images) { store.get(item, 600); await tick() }
  store.frame = 30
  for (const item of images.slice(0, 5)) store.peek(item)
  store.trim()
  assert.equal(store.size, 14)
  assert.ok(images.slice(0, 5).every(item => store.peek(item)))
  assert.equal(closed, 10)
  store.trim(true)
  assert.equal(store.size, 5)
  assert.equal(closed, 19)
  store.dispose()
  assert.equal(closed, 24)
})

test('hover playback wakes on video frames and stops requesting them when the pointer leaves', t => {
  const original = globalThis.document
  let id = 0, paints = 0
  const callbacks = new Map<number, () => void>()
  const video = {
    play: async () => {}, pause() {}, removeAttribute() {}, load() {},
    requestVideoFrameCallback(cb: () => void) { callbacks.set(++id, cb); return id },
    cancelVideoFrameCallback(token: number) { callbacks.delete(token) },
  }
  globalThis.document = { createElement: () => video } as unknown as Document
  t.after(() => { globalThis.document = original })
  const player = new HoverVideo(pendingSource().source, () => paints++)
  const entry: Entry = { ...entries[0], fileType: 'video', name: 'clip.mp4', path: '/clip.mp4' }
  player.set(entry)
  player.set(entry)
  assert.equal(player.needsAnimation, false)
  assert.equal(callbacks.size, 1)
  const next = callbacks.get(1)!
  callbacks.delete(1)
  next()
  assert.equal(paints, 1)
  assert.equal(callbacks.size, 1)
  player.set(null)
  assert.equal(callbacks.size, 0)
})

test('oversized posters respect the requested tier and release the intermediate decode', async t => {
  const original = globalThis.createImageBitmap
  const released: number[] = []
  globalThis.createImageBitmap = (async (_input: unknown, options?: ImageBitmapOptions) => {
    const width = options?.resizeWidth ?? 640, height = options?.resizeHeight ?? 320
    return { width, height, close() { released.push(width) } }
  }) as typeof createImageBitmap
  const store = new ThumbStore({
    root: async () => null, list: async () => [], contentUrl: () => '', thumbnail: async () => new Blob(['large']),
  })
  t.after(() => { store.dispose(); globalThis.createImageBitmap = original })
  store.get(entries[0], 80)
  await tick()
  assert.equal(store.peek(entries[0])?.width, 128)
  assert.equal(store.peek(entries[0])?.height, 64)
  assert.deepEqual(released, [640])
  store.dispose()
  assert.deepEqual(released, [640, 128])
})

test('a dense static viewport converges instead of reloading capacity evictions on every frame', async t => {
  const original = globalThis.createImageBitmap
  const requests: number[] = []
  globalThis.createImageBitmap = (async (blob: Blob) => {
    const edge = Number(await blob.text())
    return { width: edge, height: edge, close() {} }
  }) as typeof createImageBitmap
  const store = new ThumbStore({
    root: async () => null, list: async () => [], contentUrl: () => '',
    thumbnail: async (_, size) => { requests.push(size); return new Blob([String(size)]) },
  })
  t.after(() => { store.dispose(); globalThis.createImageBitmap = original })
  const files = Array.from({ length: 60 }, (_, i) => ({ ...entries[0], id: String(i) }))
  async function frame() {
    store.frame++
    for (const entry of files) store.get(entry, 700)
    store.endFrame()
    await tick()
  }
  for (let i = 0; i < 15; i++) await frame()
  const count = requests.length
  assert.ok(requests.includes(320))
  assert.equal(store.size, files.length)
  await frame()
  assert.equal(requests.length, count)
  store.resetView()
  await frame()
  assert.ok(requests.length > count)
})
