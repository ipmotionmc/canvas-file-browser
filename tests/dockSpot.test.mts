import test from 'node:test'
import assert from 'node:assert/strict'
import { nearestSpot, parseSpot } from '../src/renderer/src/ui/dockSpot.ts'

const rect = { left: 0, top: 0, right: 1200, bottom: 800 }

test('tool dock snaps to the nearest canvas edge', () => {
  assert.equal(nearestSpot(600, 780, rect), 'bottom')
  assert.equal(nearestSpot(600, 30, rect), 'top')
  assert.equal(nearestSpot(20, 400, rect), 'left')
  assert.equal(nearestSpot(1185, 400, rect), 'right')
  assert.equal(nearestSpot(600, 400, { left: 0, top: 0, right: 1200, bottom: 800 }), 'bottom', 'ties prefer the default spot')
})

test('stored dock spots fall back to the bottom', () => {
  assert.equal(parseSpot('left'), 'left')
  assert.equal(parseSpot(null), 'bottom')
  assert.equal(parseSpot('middle'), 'bottom')
})
