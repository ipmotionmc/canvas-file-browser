import test from 'node:test'
import assert from 'node:assert/strict'
import { fitMediaCaption, mediaBounds, mediaCaption, seedBounds } from '../src/renderer/src/canvas/mediaGeometry.ts'

test('seed placeholders and their outputs share the same bounds at every supported ratio', () => {
  const frame = { x: -18, y: 10, w: 280, h: 185 }
  for (const aspectRatio of ['16:9', '9:16', '3:4', '4:3', '21:9', '1:1']) {
    const [w, h] = aspectRatio.split(':').map(Number)
    const bounds = seedBounds(frame, { kind: 'video', aspectRatio })
    const output = mediaBounds(frame, w * 100, h * 100)
    for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(bounds[k] - output[k]) < 1e-8)
  }
  assert.deepEqual(seedBounds(frame, { kind: 'audio' }), mediaBounds(frame, 5, 2))
  assert.deepEqual(seedBounds(frame, { aspectRatio: '0:0' }), mediaBounds(frame, 4, 3))
})

test('portrait and panorama boundaries exclude letterboxing and filenames at every zoom', () => {
  for (const zoom of [.1, 1, 5]) for (const [width, height] of [[120, 300], [1800, 300], [300, 300]]) {
    const frame = { x: 30, y: 50, w: 300 * zoom, h: 210 * zoom }
    const image = mediaBounds(frame, width, height)
    assert.ok(Math.abs(image.w / image.h - width / height) < 1e-8)
    assert.ok(image.x >= frame.x && image.y >= frame.y)
    assert.equal(image.y + image.h, frame.y + frame.h)
    assert.ok(image.x + image.w <= frame.x + frame.w)
    const label = mediaCaption(image)
    assert.equal(label.x, image.x); assert.equal(label.w, image.w)
    assert.ok(label.y > image.y + image.h)
    if (width < height) assert.ok(image.w < frame.w / 2, 'portrait has no phantom wide card')
  }
})

test('captions stay clickable in tight rows and yield to touching cards', () => {
  const image = { x: 10, y: 10, w: 100, h: 80 }
  const card = { sx: 15, sy: 106, sw: 90, sh: 80 }
  assert.deepEqual(fitMediaCaption(image, [card]), { x: 10, y: 90, w: 100, h: 16 })
  assert.equal(fitMediaCaption(image, [{ ...card, sy: 92 }]), null)
  assert.deepEqual(fitMediaCaption(image, [{ ...card, sx: 110 }]), mediaCaption(image))
  assert.deepEqual(fitMediaCaption(image, [card], 1), mediaCaption(image))
})
