import test from 'node:test'
import assert from 'node:assert/strict'
import { draftCamera, focusArea, focusCamera, withinFocusArea } from '../src/renderer/src/canvas/focusGeometry.ts'
import { mediaBounds, mediaCaption } from '../src/renderer/src/canvas/mediaGeometry.ts'

test('focusing portraits, panoramas and legacy padded images keeps content and caption clear of controls', () => {
  for (const [width, height] of [[1400, 900], [720, 400], [320, 240]]) {
    for (const [iw, ih] of [[100, 6000], [6000, 100], [200, 200], [120, 300]]) {
      const rect = mediaBounds({ x: -420, y: 180, w: 300, h: 210 }, iw, ih)
      const area = focusArea(width, height, 22)
      const cam = focusCamera(rect, area, width, height, 320)
      const screen = { x: (rect.x - cam.ox) * cam.z + width / 2, y: (rect.y - cam.oy) * cam.z + height / 2, w: rect.w * cam.z, h: rect.h * cam.z }
      assert.ok(withinFocusArea(screen, area))
      assert.ok(Math.max(screen.w, screen.h) <= 320.001)
      assert.ok(Math.abs(screen.w / screen.h - iw / ih) < 1e-8)
      assert.ok(Math.abs(screen.x + screen.w / 2 - (area.x + area.w / 2)) < 1e-8)
      assert.ok(Math.abs(screen.y + screen.h / 2 - (area.y + area.h / 2)) < 1e-8)
      const caption = mediaCaption(screen)
      assert.ok(caption.y + caption.h < height)
    }
  }
})

test('draft preview stays above the editor after the engine applies minimum zoom', () => {
  const group = { x: 0, y: 0, w: 940, h: 314 }
  const slot = { x: 590, y: 59, w: 350, h: 196 }
  const cam = draftCamera(group, slot, 655, 618, 320, 1, .57)!
  assert.equal(cam.z, 181 / 314)
  for (const rect of [slot, group]) {
    const screen = { x:(rect.x-cam.ox)*cam.z+327.5, y:(rect.y-cam.oy)*cam.z+309, w:rect.w*cam.z,h:rect.h*cam.z }
    assert.ok(withinFocusArea(screen,{ x:20, y:14, w:615, h:181 }))
  }
  const limited = draftCamera(group, slot, 655, 618, 320, 1, .9)!
  assert.equal(limited.z, .9)
  assert.ok(withinFocusArea({
    x:(slot.x-limited.ox)*limited.z+327.5, y:(slot.y-limited.oy)*limited.z+309,
    w:slot.w*limited.z,h:slot.h*limited.z
  },{ x:20, y:14, w:615, h:181 }))
  assert.equal(draftCamera(group, slot, 655, 390, 320, 1, .57), undefined)
})
