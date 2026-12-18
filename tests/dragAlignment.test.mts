import test from 'node:test'
import assert from 'node:assert/strict'
import { DragAlignment, selectionBounds } from '../src/renderer/src/canvas/dragAlignment.ts'
import { folderGutter } from '../src/renderer/src/canvas/selectionLayout.ts'
import { previewBox } from '../src/renderer/src/canvas/overviewTiles.ts'
import { gridLevel } from '../src/renderer/src/canvas/dotGrid.ts'
import { dragExpansion, dragSnapshot, bubbleLayout, geometry, restoreGeometry, type SpatialNode } from '../src/renderer/src/canvas/spatialLayout.ts'

const box = { x: 0, y: 0, w: 80, h: 40 }
const view = { x: -10, y: -10, w: 510, h: 410 }

test('same screen-space acquisition and release distances at different zoom levels', () => {
  for (const z of [.25, 1, 6]) {
    const snap = new DragAlignment(box, [{ ...box, x: 150, y: 180 }], z, view)
    const move = (px: number, bypass = false) => snap.move(150 + px / z, 0, 0, 0, bypass)
    assert.equal(move(6).dx, 150 + 6 / z)
    assert.equal(move(4).dx, 150)
    assert.equal(move(7).dx, 150)
    assert.equal(move(9).dx, 150 + 9 / z)
    assert.equal(move(2, true).dx, 150 + 2 / z)
    assert.deepEqual(snap.guides, [])
    assert.equal(move(6).dx, 150 + 6 / z)
  }
})

test('one guide per axis spans all visible aligned edges and follows a rigid selection', () => {
  const moving = selectionBounds([box, { ...box, x: 100, y: 60 }])
  assert.deepEqual(moving, { x: 0, y: 0, w: 180, h: 100 })
  const snap = new DragAlignment(moving, [
    { ...box, x: 210, y: 300 }, { ...box, x: 210, y: 360 }, { ...box, x: 20, y: 70 },
    { ...box, x: 213, y: 650 },
  ], 1, view)
  assert.deepEqual(snap.move(213, 68, 0, 0, false), { dx: 210, dy: 70 })
  assert.deepEqual(snap.guides, [
    { axis: 'x', position: 210, from: 70, to: 400 },
    { axis: 'y', position: 70, from: 20, to: 390 },
  ])
  assert.equal(snap.move(211, 670, 0, 600, false).dx, 213)
})

test('unequal widths can align centers without nudging the stationary axis', () => {
  const snap = new DragAlignment(box, [{ x: 200, y: 2, w: 120, h: 50 }], 1, view)
  assert.deepEqual(snap.move(217, 0, 0, 0, false), { dx: 220, dy: 0 })
  assert.deepEqual(snap.guides, [{ axis: 'x', position: 260, from: 0, to: 52 }])
})

test('drag rollback touches only the selected siblings and their ancestors', () => {
  const node = (parent: SpatialNode | null): SpatialNode => {
    const n = { pos: { x: 0, y: 0 }, s: 1, width: 300, height: 200, parent, children: [] }
    parent?.children?.push(n)
    return n
  }
  const root = node(null), folder = node(root), a = node(folder), b = node(folder), other = node(root)
  const before = dragSnapshot(a, [a, b])
  assert.equal(before.size, 4)
  a.pos.x = -450
  b.pos.y = 700
  other.pos.y = 10
  bubbleLayout(a)
  assert.ok(root.width > 300)
  restoreGeometry(before)
  assert.deepEqual([root.width, folder.width, a.pos.x, b.pos.y, other.pos.y], [300, 300, 0, 0, 10])
})

test('the finer grid reaches full opacity before becoming the main grid', () => {
  for (const z of [.125, .5, 1, 2, 64]) {
    const below = gridLevel(z * .99999), at = gridLevel(z)
    assert.equal(below.fade, 1)
    assert.equal(at.fade, 0)
    assert.ok(Math.abs(below.pitch / 2 - at.pitch) < .001)
  }
})

test('overview preview stays inside the surface and clears the hovered tile and dock', () => {
  for (const ratio of [0.4, 1, 2.5]) {
    for (const y of [12, 236, 460]) {
      const tile = { x: 320, y, w: 50, h: 30 }
      const box = previewBox(tile, 375, 600, ratio)!
      assert.ok(box.x > 0 && box.x + box.w <= 365)
      assert.ok(box.y + box.h < y || box.y > y + tile.h)
      assert.ok(box.y + box.h <= 532)
      assert.ok(Math.abs(box.imageW / box.imageH - ratio) < 1e-6)
    }
  }
  assert.equal(previewBox(box, 300, 125, 1), undefined)
})

test('a short diagonal drag can leave its original alignment without a sticky first step', () => {
  for (const z of [.3, 1, 5]) {
    const snap = new DragAlignment(box, [{ ...box, x: 0, y: 160 }, { ...box, x: 250, y: 0 }], z, view)
    snap.move(0, 0, 0, 0, false)
    assert.deepEqual(snap.move(4 / z, 4 / z, 0, 0, false), { dx: 4 / z, dy: 4 / z })
  }
})

test('equal spacing fills a row gap, extends either end and honours Shift', () => {
  const first = { ...box, x: 100 }, last = { ...box, x: 300 }
  const snap = new DragAlignment(box, [first, last], 1, view)
  assert.equal(snap.move(197, 0, 0, 0, false).dx, 200)
  assert.deepEqual(snap.guides.filter(g => g.spacing).map(g => [g.from, g.to]), [[180, 200], [280, 300]])
  assert.equal(snap.move(206, 0, 0, 0, false).dx, 200)
  assert.equal(snap.move(203, 0, 0, 0, true).dx, 203)
  assert.deepEqual(snap.guides, [])
  const extend = new DragAlignment({ ...box, x: 30 }, [first, { ...box, x: 200 }], 1, view)
  assert.equal(extend.move(273, 0, 0, 0, false).dx, 270)
  assert.equal(extend.move(-28, 0, 0, 0, false).dx, -30)
  assert.equal(extend.move(273, 180, 0, 0, false).dx, 273)
})

test('vertical spacing respects unequal heights, zoom and viewport visibility', () => {
  const snap = new DragAlignment(box, [{ ...box, y: 20, h: 50 }, { ...box, y: 150 }], 2, view)
  assert.equal(snap.move(0, 93, 0, 0, false).dy, 93)
  assert.equal(snap.move(0, 92, 0, 0, false).dy, 90)
  assert.equal(snap.move(0, 92, 0, 100, false).dy, 92)
})

test('guide choice favours nearby peers and releases distant ones during the same drag', () => {
  const large = { x: 0, y: 0, w: 900, h: 1000 }
  const snap = new DragAlignment(box, [
    { ...box, x: 200, y: 530 }, { ...box, x: 201, y: 80 }, { ...box, x: 201, y: 900 },
  ], 1, large)
  assert.equal(snap.move(198, 0, 0, 0, false).dx, 201)
  assert.deepEqual(snap.guides, [{ axis: 'x', position: 201, from: 0, to: 120 }])
  assert.equal(snap.move(207, 830, 0, 0, false).dx, 207)
  const far = new DragAlignment(box, [{ ...box, x: 160, y: 920 }], 1, large)
  assert.equal(far.move(163, 0, 0, 0, false).dx, 163)
  assert.deepEqual(far.guides, [])
})

test('first two folders snap to a title-safe gutter in either direction, even with a rigid selection', () => {
  const gutter = folderGutter(.5)
  assert.equal(gutter.y, 80)
  const first = { ...box, folder: true, x: 180, y: 150 }
  const moving = selectionBounds([box, { ...box, x: 40 }])
  for (const z of [.5, 1, 3]) {
    const snap = new DragAlignment(moving, [first], z, view, gutter)
    for (const x of [180 - gutter.x - moving.w, 260 + gutter.x]) {
      assert.equal(snap.move(x + 3 / z, 150, 0, 0, false).dx, x)
      assert.equal(snap.guides.filter(g => g.spacing).length, 1)
      assert.equal(snap.move(x + 6 / z, 150, 0, 0, false).dx, x)
      assert.equal(snap.move(x + 3 / z, 150, 0, 0, true).dx, x + 3 / z)
      assert.deepEqual(snap.guides, [])
    }
    for (const y of [150 - gutter.y - moving.h, 190 + gutter.y]) {
      assert.equal(snap.move(180, y + 3 / z, 0, 0, false).dy, y)
      const ruler = snap.guides.find(g => g.spacing)!
      assert.equal(ruler.to - ruler.from, gutter.y)
      assert.ok(ruler.position >= 240)
    }
  }
  const file = new DragAlignment(box, [{ ...first, folder: false }], 1, view, gutter)
  assert.equal(file.move(298, 150, 0, 0, false).dx, 298)
})

test('real spacing wins over the default gutter and can confirm a column guide', () => {
  const row = [{ ...box, x: 100, folder: true }, { ...box, x: 200, folder: true }]
  const snap = new DragAlignment(box, [...row, { ...box, x: 300, y: 130 }], 1, view, folderGutter(1))
  assert.equal(snap.move(297, 0, 0, 0, false).dx, 300)
  assert.deepEqual(snap.guides.filter(g => g.spacing).map(g => [g.from, g.to]), [[180, 200], [280, 300]])
  assert.ok(snap.guides.some(g => !g.spacing && g.axis === 'x' && g.position === 300))
  assert.equal(snap.move(318, 0, 0, 0, false).dx, 318)
})

test('a closer equal gap beats an unrelated column without oscillating on the next move', () => {
  const snap = new DragAlignment(box, [
    { ...box, x: 100 }, { ...box, x: 300 }, { ...box, x: 204, y: 180 },
  ], 1, view)
  assert.equal(snap.move(201, 0, 0, 0, false).dx, 200)
  assert.equal(snap.move(205, 0, 0, 0, false).dx, 200)
  assert.equal(snap.move(208, 0, 0, 0, false).dx, 204)
  assert.ok(snap.guides.every(g => !g.spacing))
})

test('drag expansion scans static siblings once and matches full layout as a drag reverses', () => {
  const make = (parent: SpatialNode | null, x = 0): SpatialNode => {
    const node = { parent, children: [], s: 1, pos: { x, y: 80 }, width: 300, height: 200 }
    parent?.children?.push(node)
    return node
  }
  const root = make(null), dir = make(root), a = make(dir), b = make(dir, 360)
  let reads = 0
  for (let i = 0; i < 1000; i++) {
    const fixed = make(dir, i)
    Object.defineProperty(fixed, 'width', { get() { reads++; return 300 } })
  }
  const before = dragSnapshot(a, [a, b])
  const expand = dragExpansion(a, [a, b])
  assert.equal(reads, 1000)
  for (const delta of [-700, 2000, 0]) {
    const move = () => {
      restoreGeometry(before)
      a.pos.x += delta
      b.pos.y += delta
    }
    move()
    const previous = reads
    expand()
    assert.equal(reads, previous)
    const result = [geometry(dir), geometry(root)]
    move()
    bubbleLayout(a)
    assert.deepEqual(result, [geometry(dir), geometry(root)])
  }
})
