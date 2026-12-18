import assert from 'node:assert/strict'
import test from 'node:test'
import { HEAD, PAD, W0, H0, type Layout } from '../src/renderer/src/canvas/layout.ts'
import { planAssetRows, planFolderColumns } from '../src/renderer/src/canvas/adaptiveLayout.ts'
import { assetRadius } from '../src/renderer/src/canvas/assetSurface.ts'
import { projectOverview } from '../src/renderer/src/canvas/focusGeometry.ts'

function check(layout: Layout, ratios: number[], width = W0, top = HEAD, bottom = H0) {
  const { cells } = layout
  assert.equal(cells.length, ratios.length)
  for (const [i, r] of cells.entries()) {
    assert.ok(r.x >= PAD - 1e-6 && r.y >= top - 1e-6 && r.h > 0 && r.w > 0)
    assert.ok(r.x + r.w <= width - PAD + 1e-6 && r.y + r.h <= bottom - PAD + 1e-6)
    assert.ok(Math.abs(r.w / r.h - ratios[i]) < 1e-6)
    for (const s of cells.slice(i + 1)) assert.ok(r.x + r.w < s.x || r.y + r.h < s.y)
  }
}

test('folder columns allocate space to busy groups, keep titles aligned and use bounded weights', () => {
  for (let count = 4; count <= 24; count++) {
    const weights = Array.from({ length: count }, (_, i) => i % 3 ? 1 : 2000)
    check(planFolderColumns(weights)!, weights.map(() => W0 / H0))
  }
  const { cells } = planFolderColumns([2,10,3,4])!
  assert.equal(cells[0].y, cells[1].y)
  assert.equal(cells[1].x, cells[3].x)
  assert.ok(cells[1].w > cells[0].w)
  assert.deepEqual(planFolderColumns([1,32,0,6]), planFolderColumns([1,10000,0,6]))
  assert.equal(planFolderColumns(Array(25).fill(3)), null)
})

test('mixed asset rows keep original indexes, proportions, balanced margins and room for captions', () => {
  for (let n = 2; n <= 24; n++) {
    const ratios = Array.from({ length: n }, (_,i) => [16/9, 9/16, 1, 2.5, 4/3][i % 5])
    const layout = planAssetRows(ratios)!
    check(layout, ratios)
    for (const y of new Set(layout.cells.map(c => c.y))) {
      const row = layout.cells.filter(c => c.y === y)
      assert.ok(Math.abs(row[0].x + row.at(-1)!.x + row.at(-1)!.w - W0) < 1e-6)
      assert.ok(row.every(c => c.h === layout.cellH))
    }
  }
  assert.equal(planAssetRows([1, NaN]), null)
  assert.equal(planAssetRows(Array(25).fill(1)), null)
})

test('five widescreen shots fill two rows with common edges and no isolated last shot', () => {
  const ratios = Array(5).fill(16/9)
  const layout = planAssetRows(ratios, { justify: true })!
  check(layout, ratios)
  const { cells } = layout
  assert.equal(layout.rows, 2)
  assert.equal(cells[0].y, cells[1].y)
  assert.equal(cells[2].y, cells[4].y)
  assert.ok(cells[2].y - cells[0].y - cells[0].h >= 44 - 1e-6)
  for (const c of [cells[0], cells[2]]) assert.ok(Math.abs(c.x - PAD) < 1e-6)
  for (const c of [cells[1], cells[4]]) assert.ok(Math.abs(c.x + c.w - W0 + PAD) < 1e-6)
})

test('mixed sheets fit portrait folders and custom gallery bounds without changing file order', () => {
  for (const [width, top, bottom] of [[W0, HEAD, H0], [W0, HEAD, 1700], [1380, 255, 920]]) {
    for (let n = 5; n <= 24; n++) {
      const ratios = Array.from({ length: n }, (_, i) => [9/16, 16/9, 1, 21/9, 3/4][i % 5])
      const layout = planAssetRows(ratios, { width, top, bottom, justify: true })!
      check(layout, ratios, width, top, bottom)
      for (const y of new Set(layout.cells.map(c => c.y))) {
        const row = layout.cells.filter(c => c.y === y)
        assert.ok(Math.abs(row[0].x + row.at(-1)!.x + row.at(-1)!.w - width) < 1e-6)
        assert.ok(row.every(c => c.h === row[0].h))
      }
    }
  }
  assert.equal(planAssetRows([1, 1], { top: H0, justify: true }), null)
})

test('overview frames distant artwork, reserving the toolbar, titles and captions in screen space', () => {
  const bounds = { x: -1300, y: 5200, w: 1100, h: 700 }
  for (const [width, height] of [[360, 700], [1500, 520], [1050, 910]]) {
    const { ox, oy, z } = projectOverview(bounds, width, height, 54, true, true, 2)
    const top = height / 2 + (bounds.y - oy) * z
    const bottom = top + bounds.h * z
    assert.ok(top >= 38 && bottom + 22 < height - 54)
    assert.ok(Math.abs(ox - (bounds.x + bounds.w / 2)) < 1e-6)
    assert.ok(Math.abs(top - 38 - (height - 54 - bottom - 22)) < 1e-6)
    assert.ok(bounds.w * z < width)
  }
  assert.equal(assetRadius(200, 160), 9)
  assert.ok(assetRadius(18, 14) <= 1)
})
