import test from 'node:test'
import assert from 'node:assert/strict'
import { FolderMotion } from '../src/renderer/src/canvas/folderMotion.ts'
import { FolderDrop } from '../src/renderer/src/canvas/folderDrop.ts'
import { Node } from '../src/renderer/src/canvas/engine.ts'
import { groupTitle } from '../src/renderer/src/canvas/groupTitle.ts'

test('shrinking edges settle in local coordinates without modifying the layout and can be interrupted', () => {
  const motion = new FolderMotion()
  const n = new Node('a', 'dir', null, null)
  n.originX = -120
  n.width = 600
  const commit = motion.capture([n], 0)
  n.originX = 0
  n.width = 480
  commit(10)
  const target = { x: 400, y: 50, w: 960, h: 1400 }
  const start = motion.project(n, target, 2, 10)
  assert.deepEqual(start, { ...target, x: 160, w: 1200 })
  const mid = motion.project(n, target, 2, 85)
  assert.ok(mid.x > start.x && mid.x < target.x)
  assert.equal(mid.x + mid.w, target.x + target.w)
  assert.deepEqual([n.width, n.originX], [480, 0])
  const repeat = motion.capture([n], 85)
  n.width = 580
  repeat(85)
  const grown = { ...target, w: 1160 }
  assert.deepEqual(motion.project(n, grown, 2, 85), mid)
  assert.equal(motion.project(n, grown, 2, 300), grown)
  const stale = motion.capture([n], 400)
  motion.clear()
  n.width = 480
  stale(410)
  assert.equal(motion.project(n, target, 2, 420), target)
})

test('wide titles stay readable at 75 percent, shrink smoothly and disappear in the distance', () => {
  const root = new Node('project', 'dir', null, null)
  const dir = new Node('shots', 'dir', root, null)
  root.children = [dir]
  dir.width = 420
  const title = (z: number) => groupTitle(dir, { x: 0, y: 80*z, w: 420*z, h: 280*z }, 900, 1)
  assert.equal(title(.3), null)
  assert.ok(title(.75)!.scale > .85)
  assert.equal(title(.75)!.opacity, 1)
  assert.ok(title(.75)!.scale < title(.85)!.scale)
  assert.ok(title(.999)!.scale < title(1)!.scale)
  assert.equal(title(1)!.scale, 1)
})

test('a folder title stays at the corner of its folder while the canvas moves', () => {
  const dir = new Node('网页', 'dir', null, null)
  dir.width = 420
  for (const x of [-300, -40, 0, 200, 700]) {
    const title = groupTitle(dir, { x, y: 80, w: 420, h: 280 }, 900, 1)!
    assert.deepEqual([title.x - x, title.w, title.scale], [0, 420, 1])
    assert.ok(title.actions.every((a) => a.x >= 0 && a.x + a.w <= 900), 'its buttons can still be reached')
  }
  assert.equal(groupTitle(dir, { x: -400, y: 80, w: 420, h: 280 }, 900, 1), null)
})

test('the drop preview caches stationary geometry and bounds work on large selections', () => {
  const folder = new Node('shots', 'dir', null, null)
  const drop = new FolderDrop([new Node('a', 'file', null, null)])
  let calls = 0
  const point = { x: 100, y: 100 }
  const build = () => { calls++; return Array.from({ length: 100 }, (_, i) => ({ x: i, y: 0, w: 20, h: 20 })) }
  drop.update(folder, 0, 0, 0)
  drop.update(folder, 0, 0, 500)
  const preview = drop.preview(folder, point, 1, build)
  assert.equal(preview.length, 1)
  assert.equal(preview[0].w, 119)
  assert.equal(drop.preview(folder, point, 1, build), preview)
  assert.equal(calls, 1)
  drop.clear()
  drop.update(folder, 0, 0, 600)
  drop.preview(folder, point, 1, build)
  assert.equal(calls, 2)
})
