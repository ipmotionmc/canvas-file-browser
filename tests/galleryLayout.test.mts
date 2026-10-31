import test from 'node:test'
import assert from 'node:assert/strict'
import { planGallery } from '../src/renderer/src/canvas/galleryLayout.ts'
import { PAD } from '../src/renderer/src/canvas/layout.ts'
import { applyDirectoryLayout, geometry, type LayoutChild } from '../src/renderer/src/canvas/spatialLayout.ts'
import { emptyLayout } from '../src/core/directoryLayout.ts'

test('contact sheets handle mixed orientations and extreme ratios without overlaps or a giant last row', () => {
  for (const count of [0, 1, 2, 7, 48, 120, 200]) for (const width of [240, 1000, 1600]) {
    const ratios = Array.from({ length: count }, (_, i) => [.6, 1, 1.8, 4, .1, NaN][i % 6])
    const { cells } = planGallery(ratios, width, 88)
    assert.equal(cells.length, count)
    for (const [i, cell] of cells.entries()) {
      assert.ok([cell.x, cell.y, cell.w, cell.h].every(Number.isFinite))
      assert.ok(cell.w > 0 && cell.h > 22 && cell.x >= PAD && cell.y >= 88)
      assert.ok(cell.x + cell.w <= width - PAD + 1e-6)
      const ratio = Number.isFinite(ratios[i]) ? Math.max(.5, Math.min(2.4, ratios[i])) : 4 / 3
      assert.ok(Math.abs(cell.w / (cell.h - 22) - ratio) < 1e-6)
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
