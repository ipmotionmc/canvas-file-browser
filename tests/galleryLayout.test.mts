import test from 'node:test'
import assert from 'node:assert/strict'
import { planGallery, planPortraitColumn } from '../src/renderer/src/canvas/galleryLayout.ts'
import { PAD } from '../src/renderer/src/canvas/layout.ts'
import { applyDirectoryLayout, geometry, type LayoutChild } from '../src/renderer/src/canvas/spatialLayout.ts'
import { emptyLayout } from '../src/core/directoryLayout.ts'

test('mixed seed layouts reserve a full height portrait column without reordering files', () => {
  for (const ratios of [[9/16, 16/9], [16/9, 9/16, 2.5], [1, 1, 1, 3/4]]) {
    const { cells } = planPortraitColumn(ratios)!
    const portrait = cells[ratios.findIndex(r => r < 1)]
    assert.ok(portrait.h > 300)
    for (const [i, cell] of cells.entries()) {
      assert.ok(Math.abs(cell.w / cell.h - ratios[i]) < 1e-8)
      assert.ok(cell.y >= 56 && cell.y + cell.h <= 700 - PAD)
      if (portrait !== cell) assert.ok(cell.x + cell.w < portrait.x)
    }
  }
  for (const ratios of [[1], [1, 2], [0.5, 0.8], [0, 1]]) assert.equal(planPortraitColumn(ratios), null)
})

test('contact sheets handle mixed orientations and extreme ratios without overlaps or a giant last row', () => {
  for (const count of [0, 1, 2, 7, 48, 120, 200]) for (const width of [240, 1000, 1600]) {
    const ratios = Array.from({ length: count }, (_, i) => [.6, 1, 1.8, 4, .1, NaN][i % 6])
    const { cells } = planGallery(ratios, width, 88)
    assert.equal(cells.length, count)
    for (const [i, cell] of cells.entries()) {
      assert.ok([cell.x, cell.y, cell.w, cell.h].every(Number.isFinite))
      assert.ok(cell.w > 0 && cell.h > 0 && cell.x >= PAD && cell.y >= 88)
      assert.ok(cell.x + cell.w <= width - PAD + 1e-6)
      const ratio = Number.isFinite(ratios[i]) ? ratios[i] : 4 / 3
      assert.ok(Math.abs(cell.w / cell.h - ratio) < 1e-6)
      for (const b of cells.slice(i + 1)) assert.ok(cell.x + cell.w <= b.x + 1e-6 || b.x + b.w <= cell.x + 1e-6 || cell.y + cell.h <= b.y + 1e-6 || b.y + b.h <= cell.y + 1e-6)
    }
  }
  const one = planGallery([1], 1600).cells[0]
  assert.ok(one.w <= 180, 'a lone photo does not fill the whole canvas')
  const many = planGallery(Array(48).fill(4 / 3)).cells
  assert.ok(Math.max(...many.map(c => c.y + c.h)) <= 700)
})

test('new files inherit typical saved visual size without moving or resizing existing files', () => {
  const make = (name: string): LayoutChild => ({ name, kind: 'file', entry: { id: name }, pos: { x: 0, y: 0 }, s: 1, width: 1000, height: 700, parent: null, children: null })
  const old = make('old.png'), added = make('new.png')
  const document = { ...emptyLayout(), items: { 'old.png': { x: 30, y: 90, width: 300, height: 240, scale: .3 } } }
  applyDirectoryLayout([old, added], planGallery([1, 1, ...Array(60).fill(1)]), document)
  assert.deepEqual(geometry(old), { ...document.items['old.png'], originX: 0, originY: 0, z: 0 })
  assert.ok(Math.abs(geometry(added).width * geometry(added).height - 300 * 240) < 1e-6)
  assert.ok(added.pos.y >= old.pos.y + 240)
})

test('upright seed series share a baseline, stay centered, and preserve the output ratio', async () => {
  const { planPortraitRows } = await import('../src/renderer/src/canvas/galleryLayout.ts')
  for (let count = 2; count <= 24; count++) {
    const ratios = Array.from({ length: count }, (_, i) => count <= 5 || i % 2 ? 9 / 16 : 3 / 4)
    const { cells, rows } = planPortraitRows(ratios)!
    if (count === 4 || count === 5) {
      assert.equal(rows, 1)
      assert.ok(cells[0].h > 295)
    }
    for (const [i, a] of cells.entries()) {
      assert.ok(Math.abs(a.w / a.h - ratios[i]) < 1e-6)
      assert.ok(a.x >= PAD - 1e-6 && a.y >= 56 - 1e-6)
      assert.ok(a.x + a.w <= 1000 - PAD + 1e-6 && a.y + a.h <= 700 - PAD + 1e-6)
      for (const b of cells.slice(i + 1)) assert.ok(a.x + a.w < b.x || a.y + a.h < b.y)
      const line = cells.filter(b => b.y === a.y)
      const last = line.at(-1)!
      assert.ok(Math.abs(line[0].x + last.x + last.w - 1000) < 1e-6)
    }
  }
  for (const invalid of [[1], [.5, 1.7], [0, .5], Array(25).fill(.5)]) assert.equal(planPortraitRows(invalid), null)
})

test('explicit portrait walls use the resized frame and leave subfolders above them', async () => {
  const { planPortraitRows } = await import('../src/renderer/src/canvas/galleryLayout.ts')
  const { cells } = planPortraitRows([.56, .7, .56, .6, .65], 740, 380, 940)!
  for (const cell of cells) {
    assert.ok(cell.y >= 380 && cell.y + cell.h <= 940 - PAD + 1e-6)
    assert.ok(cell.x >= PAD - 1e-6 && cell.x + cell.w <= 740 - PAD + 1e-6)
  }
  assert.equal(planPortraitRows([.5, .75], 740, 920, 940), null)
})
