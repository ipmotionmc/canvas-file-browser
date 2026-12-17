import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draggedBounds, windowEdges } from '../src/core/windowResize.ts'

// The external monitor sits above and to the left of the built-in display.
const initial = { x: -900, y: -1250, width: 1000, height: 780 }
const start = { x: -893, y: -1243 }
const minimum: [number, number] = [640, 480]

test('window edges support negative screen positions and keep the opposite corner anchored', () => {
  const pointer = { x: start.x - 55, y: start.y - 23 }
  for (const edge of windowEdges) {
    const next = draggedBounds(edge, initial, start, pointer, minimum, -1400)
    assert.equal(next.x, initial.x - (edge.includes('w') ? 55 : 0))
    assert.equal(next.y, initial.y - (edge.includes('n') ? 23 : 0))
    assert.equal(next.x + next.width, initial.x + initial.width - (edge.includes('e') ? 55 : 0))
    assert.equal(next.y + next.height, initial.y + initial.height - (edge.includes('s') ? 23 : 0))
    assert.deepEqual(draggedBounds(edge, initial, start, start, minimum, -1400), initial)
  }
})

test('minimum size and the menu bar clamp the dragged sides without moving the other sides', () => {
  assert.deepEqual(draggedBounds('nw', initial, start, { x: 100, y: 200 }, minimum, -1400), {
    x: -540,
    y: -950,
    width: 640,
    height: 480,
  })
  assert.deepEqual(draggedBounds('se', initial, start, { x: -1800, y: -2000 }, minimum, -1400), {
    ...initial,
    width: 640,
    height: 480,
  })
  assert.deepEqual(draggedBounds('n', initial, start, { x: 0, y: -1900 }, minimum, -1400), {
    ...initial,
    y: -1400,
    height: 930,
  })
})
