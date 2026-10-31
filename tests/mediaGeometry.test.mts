import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaBounds, mediaCaption } from '../src/renderer/src/canvas/mediaGeometry.ts'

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
