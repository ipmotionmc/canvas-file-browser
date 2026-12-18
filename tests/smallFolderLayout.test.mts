import test from 'node:test'
import assert from 'node:assert/strict'
import { H0, HEAD, PAD, PORTRAIT_RATIO, W0 } from '../src/renderer/src/canvas/layout.ts'
import { planSmallFolder } from '../src/renderer/src/canvas/smallFolderLayout.ts'
import { notePreview } from '../src/renderer/src/canvas/notePreview.ts'

test('small folders preserve file order and image ratios without collisions or frame growth', () => {
  const kinds = [null, 9/16, 1, 4/3, 16/9, 2.5]
  for (const tall of [false, true]) for (let n = 1; n <= 4; n++) {
    const height = tall ? W0 * PORTRAIT_RATIO : H0
    for (let k = 0; k < kinds.length ** n; k++) {
      const inputs = Array.from({ length: n }, (_, i) => kinds[Math.floor(k / kinds.length ** i) % kinds.length])
      const { cells } = planSmallFolder(inputs, tall)!
      assert.equal(cells.length, n)
      for (const [index, r] of cells.entries()) {
        assert.ok(r.w > 0 && r.h > 0 && r.x >= PAD && r.y >= HEAD - 1e-6)
        assert.ok(r.x + r.w <= W0 - PAD && r.y + r.h <= height - PAD + 1e-6)
        const aspect = inputs[index]
        if (aspect !== null) assert.ok(Math.abs(r.w / r.h - aspect) < 1e-6)
        for (const s of cells.slice(index + 1)) assert.ok(r.x + r.w < s.x || r.y + r.h < s.y)
      }
    }
  }
  for (const invalid of [[], [0], [NaN], [Infinity], Array(5).fill(null)]) assert.equal(planSmallFolder(invalid, false), null)
})

test('a tall group centers a single still and uses both halves for two documents', () => {
  const [photo] = planSmallFolder([16/9], true)!.cells
  assert.equal(photo.x + photo.w / 2, W0 / 2)
  assert.ok(Math.abs(photo.y + photo.h / 2 - W0 * PORTRAIT_RATIO / 2) < 20)
  const [a,b] = planSmallFolder([null, null], true)!.cells
  assert.equal(a.x, b.x)
  assert.ok(b.y > a.y + a.h && b.y + b.h > 1600)
  for (let n = 1; n <= 4; n++) {
    const { cells } = planSmallFolder(Array(n).fill(null), false)!
    assert.ok(cells.reduce((sum, c) => sum + c.w * c.h, 0) > W0 * H0 * .7)
  }
  const triple = planSmallFolder([16/9, 16/9, 16/9], false)!.cells
  assert.ok(triple[0].w > triple[1].w)
  assert.equal(triple[1].w, triple[2].w)
})

test('note cards wrap Chinese and English, preserve graphemes, and reuse a bounded excerpt', () => {
  let measurements = 0
  const segments = new Intl.Segmenter()
  const ctx = { font: '10px sans-serif', measureText(s: string) {
    measurements++
    return { width: Array.from(segments.segment(s)).length * 4 } as TextMetrics
  } }
  const lines = ['天空一片蓝🌤️海水也蓝', '', 'sun and sea']
  const rows = notePreview(lines, 24, 4, ctx)
  assert.deepEqual(rows, ['天空一片蓝🌤️', '海水也蓝', 'sun', 'and…'])
  const before = measurements
  assert.equal(notePreview(lines, 25, 4, ctx), rows)
  assert.equal(measurements, before)
  assert.deepEqual(notePreview(lines, 24, 2, ctx), ['天空一片蓝🌤️', '海水也蓝…'])
  assert.deepEqual(notePreview(['字'.repeat(200000)], 16, 2, ctx), ['字字字字', '字字字…'])
})
