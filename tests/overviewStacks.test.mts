import test from 'node:test'
import assert from 'node:assert/strict'
import { planGallery } from '../src/renderer/src/canvas/galleryLayout.ts'
import {
  planStacks, revealThreshold, stackCover, StackTransition, stackViewport,
} from '../src/renderer/src/canvas/overviewStacks.ts'

const items = planGallery(Array(120).fill(4 / 3)).cells.map((frame, item) => ({ item, frame }))

test('a dense 120-file contact sheet yields six spatial covers without moving any file', () => {
  const before = structuredClone(items)
  const stacks = planStacks(items)
  assert.deepEqual(stacks.map(s => s.members.length), [20, 20, 20, 20, 20, 20])
  assert.deepEqual(stacks.flatMap(s => s.members).sort((a, b) => a - b), items.map(p => p.item))
  assert.deepEqual(items, before)
  for (const { bounds: b } of stacks) {
    const card = stackCover(b)
    assert.ok(card.x > b.x && card.y > b.y)
    assert.ok(card.x + card.w < b.x + b.w && card.y + card.h < b.y + b.h)
  }
})

test('small folders, isolated files and deliberately enlarged artwork stay independent', () => {
  assert.deepEqual(planStacks(items.slice(0, 11)), [])
  const sparse = items.map(({ item }) => ({ item, frame: { x: item * 400, y: item % 3 * 500, w: 60, h: 50 } }))
  assert.deepEqual(planStacks(sparse), [])
  const large = { item: 800, frame: { x: 250, y: 100, w: 400, h: 300 } }
  assert.deepEqual(planStacks([...items, large]), planStacks(items))
})

test('pan and translation do not regroup files and narrow panes can open a whole region', () => {
  const shifted = items.map(({ item, frame }) => ({
    item, frame: { ...frame, x: frame.x - 4000, y: frame.y + 740 },
  }))
  const groups = planStacks(items)
  assert.deepEqual(planStacks(shifted).map(s => s.members), groups.map(s => s.members))
  for (const stack of groups) {
    for (const width of [390, 640, 1200]) {
      const viewport = stackViewport(width, 650)
      const fit = Math.min(viewport.w / stack.bounds.w, viewport.h / stack.bounds.h)
      assert.ok(fit * stack.size >= revealThreshold(stack, viewport))
    }
  }
})

test('a stopped zoom settles, avoids rapid toggles and honors reduced motion', () => {
  const layer = new StackTransition()
  assert.equal(layer.update(40, 78, 0), 1)
  assert.equal(layer.update(79, 78, 65), .5)
  assert.equal(layer.update(71, 78, 131), 0)
  assert.equal(layer.update(70, 78, 360), 0)
  assert.equal(layer.update(62, 78, 560), 1)
  assert.equal(layer.update(79, 78, 561, true), 0)
})
