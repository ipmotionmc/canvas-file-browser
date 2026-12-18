import test from 'node:test'
import assert from 'node:assert/strict'
import { MediaReveal, REVEAL_MS } from '../src/renderer/src/canvas/mediaReveal.ts'
import { advanceSeedReveal, beginSeedReveal, paintRevealingFrame } from '../src/renderer/src/canvas/seedReveal.ts'

test('first frames near timeout finish fading, while late or offscreen results skip the old seed', () => {
  const begin = () => beginSeedReveal({ state: 'running', phase: '下载中', kind: 'image' }, 0)
  const fade = begin()
  assert.equal(advanceSeedReveal(fade, 3999, 1, true, false), 0)
  assert.equal(advanceSeedReveal(fade, 4129, 2, true, false), .5)
  assert.equal(advanceSeedReveal(fade, 4259, 3, true, false), 1)
  assert.equal(advanceSeedReveal(begin(), 4000, 1, false, false), 1)
  assert.equal(advanceSeedReveal(begin(), 1, 1, true, true), 1)
  const hidden = begin()
  assert.equal(advanceSeedReveal(hidden, 10, 1, false, false), 0)
  assert.equal(advanceSeedReveal(hidden, 150, 6, true, false), 1)
})

test('a landscape frame fills a portrait transition without stretching or changing the source', () => {
  const src = { width: 160, height: 90 } as ImageBitmap
  const calls: unknown[][] = []
  const ctx = { drawImage: (...args: unknown[]) => calls.push(args) } as unknown as CanvasRenderingContext2D
  paintRevealingFrame(ctx, src, 160, 90, { x: 12, y: 24, w: 90, h: 180 })
  assert.deepEqual(calls, [[src, 57.5, 0, 45, 90, 12, 24, 90, 180]])
})

test('a visible cold preview fades from the last placeholder aspect, even during an original upgrade', () => {
  const fade = new MediaReveal()
  fade.update(1, 0, 'a', 1.5, false, 'single')
  fade.update(2, 800, 'a', .5, true, 'preview')
  assert.equal(fade.opacity, 0)
  assert.equal(fade.aspect, 1.5)
  fade.update(3, 800 + REVEAL_MS / 2, 'a', .5, true, 'original')
  assert.equal(fade.opacity, .5)
  assert.equal(fade.sharpness, 0)
  fade.update(4, 800 + REVEAL_MS / 2 + 60, 'a', .5, true, 'original')
  assert.equal(fade.sharpness, .5)
  assert.ok(fade.opacity > .5)
  assert.equal(fade.update(5, 1100, 'a', .5, true, 'original'), false)
  assert.equal(fade.sharpness, 1)
  assert.equal(fade.opacity, 1)
})

test('warm hits, revised files, viewport re-entry and evicted previews never replay a stale fade', () => {
  const fade = new MediaReveal()
  assert.equal(fade.update(1, 0, 'a', 1, true, 'single'), false)
  fade.update(2, 10, 'a', 1, false, 'single')
  assert.equal(fade.update(3, 20, 'b', 1, true, 'single'), false)
  fade.update(4, 30, 'b', 1, false, 'single')
  assert.equal(fade.update(6, 50, 'b', 1, true, 'single'), false)
  fade.update(7, 60, 'b', 1, true, 'preview')
  fade.update(8, 70, 'b', 1, true, 'original')
  assert.equal(fade.sharpness, 0)
  assert.equal(fade.update(9, 80, 'b', 1, true, 'single'), false)
  assert.equal(fade.sharpness, 1)
})
