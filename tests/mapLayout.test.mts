import test from 'node:test'
import assert from 'node:assert/strict'
import { planMap, W0, H0, HEAD } from '../src/renderer/src/canvas/layout.ts'

test('mixed file and folder layouts stay inside their container without overlap', () => {
  // Include the layout switch at 32/33, every small-directory size, and large buckets.
  for (const count of [...Array.from({ length: 34 }, (_, i) => i), 60, 120, 200]) {
    const weights = Array.from({ length: count }, (_, i) => [1, 1.3, 1.5, 1.4][i % 4])
    const { cells } = planMap(weights)
    assert.equal(cells.length, count)
    for (const [i, cell] of cells.entries()) {
      assert.ok([cell.x, cell.y, cell.w, cell.h].every(Number.isFinite))
      assert.ok(cell.w > 0 && cell.h > 0)
      assert.ok(cell.x >= 0 && cell.y >= HEAD)
      assert.ok(cell.x + cell.w <= W0 + 1e-8 && cell.y + cell.h <= H0 + 1e-8)
      assert.ok(Math.abs(cell.h / cell.w - H0 / W0) < 1e-8)
      for (const other of cells.slice(i + 1)) {
        assert.ok(cell.x + cell.w <= other.x || other.x + other.w <= cell.x || cell.y + cell.h <= other.y || other.y + other.h <= cell.y, `${count} items overlap`)
      }
    }
  }
})
