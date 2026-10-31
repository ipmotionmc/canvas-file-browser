import test from 'node:test'
import assert from 'node:assert/strict'
import { ThumbStore } from '../src/renderer/src/canvas/media.ts'
import type { Entry, FileSource } from '../src/core/types.ts'

test('explicit gallery reads share bounded in-flight thumbnails and settle failed previews', async t => {
  const original = globalThis.createImageBitmap
  globalThis.createImageBitmap = (async () => ({ width: 240, height: 320, close() {} })) as typeof createImageBitmap
  t.after(() => { globalThis.createImageBitmap = original })
  const entries: Entry[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i), path: `/test/${i}.tiff`, name: `${i}.tiff`, kind: 'file', fileType: 'image', size: 1, mtime: 1 }))
  let running = 0, max = 0, calls = 0
  const source: FileSource = { root: async () => null, list: async () => [], contentUrl: () => '', thumbnail: async entry => {
    calls++; max = Math.max(max, ++running)
    await new Promise(resolve => setTimeout(resolve, 5))
    running--
    if (entry.id === '9') throw new Error('unsupported preview')
    return new Blob(['thumbnail'])
  } }
  const store = new ThumbStore(source)
  for (let i = 0; i < 20; i++) store.get(entries[0])
  const dimensions = await store.prepare(entries)
  assert.equal(calls, 10, 'drawing and explicit reads reuse the same request')
  assert.ok(max <= 6)
  assert.deepEqual(dimensions[0], { width: 240, height: 320 })
  assert.equal(dimensions[9], null)
  assert.deepEqual(await store.prepare([entries[0], entries[9]]), [dimensions[0], null])
  assert.equal(calls, 10)
})
