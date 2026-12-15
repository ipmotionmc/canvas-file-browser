import assert from 'node:assert/strict'
import test from 'node:test'
import { ViewportIndex } from '../src/renderer/src/canvas/viewportIndex.ts'
import { frameBox, paintOrder, type SpatialNode } from '../src/renderer/src/canvas/spatialLayout.ts'

function makeScene() {
  const nodes = Array.from({ length: 10_000 }, (_, id) => ({
    id, pos: { x: id % 100 * 220 - 4000, y: Math.floor(id / 100) * 150 - 3000 },
    width: 200, height: 120, s: (id % 4 + 1) * .5, z: id % 23,
    originX: -id % 80, originY: -id % 43, children: null, parent: null,
  }))
  nodes.push({ ...nodes[0], id: nodes.length, width: 44_000, height: 30_000, z: 5 })
  return nodes
}

test('viewport culling matches a full paint pass and preserves the top hit including large backdrops', () => {
  const nodes = makeScene()
  const index = new ViewportIndex(nodes)
  const order = paintOrder(nodes)
  function contains(x: number, y: number, n: SpatialNode) {
    const b = frameBox(n)
    return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
  }
  for (let i = 0; i < 65; i++) {
    const x = (i * 937) % 24000 - 4000, y = (i * 503) % 16000 - 3000
    const w = 900 / (1 + i % 9), h = w * .7
    const visible = (n: SpatialNode) => {
      const b = frameBox(n)
      return b.x <= x + w && b.x + b.width >= x && b.y <= y + h && b.y + b.height >= y
    }
    const group = index.candidates(x, y, x + w, y + h)
    assert.ok(group.length < 150)
    assert.deepEqual(group.filter(visible).map(n => n.id), order.filter(visible).map(n => n.id))
    assert.equal(index.topAt(x, y, contains), order.findLast(n => contains(x, y, n)))
  }
  assert.equal(index.candidates(-5000, -5000, 30000, 30000), index.order)
  assert.equal(nodes[1].id, 1, 'building the index must not reorder the directory')
})
