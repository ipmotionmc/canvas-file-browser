import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyLayout, parseDirectoryLayout } from '../src/core/directoryLayout.ts'
import { readLayout, saveLayouts, layoutDirectoryInRoot } from '../src/main/layoutRepository.ts'
import { bubbleLayout, geometry, assignGeometry, snapshotGeometry, restoreGeometry, setFrame, applyDirectoryLayout, arrangeChildren, frameBox, type SpatialNode } from '../src/renderer/src/canvas/spatialLayout.ts'
import { folderHeader, FOLDER_HEADER_HEIGHT } from '../src/renderer/src/canvas/folderHeader.ts'
import { planMap } from '../src/renderer/src/canvas/layout.ts'
import { seedPlacement } from '../src/renderer/src/canvas/seedPlacement.ts'
import { placeNear, resizeFrame, expandFrame, contentMinimum } from '../src/renderer/src/canvas/spatialLayout.ts'
import { frameHandles, resizeCursor } from '../src/renderer/src/canvas/resizeHandles.ts'

test('new seeds center on free space and skip adjacent occupied intervals', () => {
  const items = [0, 120, 240].map(x => ({ x, y: 0, width: 100, height: 600, scale: 1 }))
  assert.deepEqual(placeNear({x: 500, y: 300}, 100, 120, items), { x: 450, y: 240 })
  assert.deepEqual(placeNear({x: 185, y: 300}, 100, 120, items), { x: 368, y: 240 })
})

test('a new derivative uses the nearest visible free side and preserves its target aspect', () => {
  const source = { x: 350, y: 250, width: 300, height: 180, scale: .3 }
  const viewport = { x: 0, y: 0, w: 980, h: 680 }
  const point = { x: 0, y: 0, width: 240, beside: { source, viewport, gap: 40 } }
  const seed = { kind: 'video' as const, aspectRatio: '9:16' }
  const right = seedPlacement(point, seed, [source])
  assert.deepEqual(right, { x: 690, y: 220, width: 135, height: 240, scale: .135 })
  const left = seedPlacement(point, seed, [source, right])
  assert.equal(left.x + left.width, source.x - 40)
  const narrow = { ...point, beside: { ...point.beside, viewport: { ...viewport, w: 675 } } }
  assert.deepEqual(seedPlacement(narrow, seed, [source]), left)
  const below = seedPlacement(point, { kind: 'image', aspectRatio: '16:9' }, [source, right, left])
  assert.equal(below.y, source.y + source.height + 40)
  assert.equal(below.x + below.width / 2, source.x + source.width / 2)
})

test('manual draft placement stays centered, then rechecks for new files before saving', () => {
  const point = { x: 120, y: 75, width: 250 }
  const audio = { kind: 'audio' as const }
  const empty = seedPlacement(point, audio, [])
  assert.deepEqual(empty, { x: -5, y: 25, width: 250, height: 100, scale: .25 })
  const next = seedPlacement(point, audio, [empty])
  assert.ok(Math.abs(next.y - empty.y) >= 128)
})

async function directory(t: Parameters<Parameters<typeof test>[1]>[0]) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'canvas-layout-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
const document = () => ({ ...emptyLayout(), items: { '照片.png': { x: 30, y: 80, width: 300, height: 210, scale: .3, note: 'extension' } }, title: '摄影作品' })

test('layout repository round-trips portable geometry and preserves unrelated/invalid metadata', async t => {
  const dir = await directory(t)
  const saved = await saveLayouts([{ path: dir, expectedRevision: null, document: document() }])
  assert.equal(saved.ok, true)
  const state = await readLayout(dir)
  assert.deepEqual(state.document, document())
  assert.ok(state.revision)
  assert.deepEqual(await fs.readdir(dir), ['layout.json'])
  const unrelated = '{"ordinary":"data"}'
  await fs.writeFile(join(dir, 'layout.json'), unrelated)
  assert.match((await readLayout(dir)).error!, /format/)
  assert.equal((await saveLayouts([{ path: dir, expectedRevision: (await readLayout(dir)).revision, document: document() }])).ok, false)
  assert.equal(await fs.readFile(join(dir, 'layout.json'), 'utf8'), unrelated)
  for (const item of [{ x: NaN }, { width: -1 }, { scale: 0 }]) {
    assert.throws(() => parseDirectoryLayout({ ...document(), items: { a: { x: 1, y: 2, width: 3, height: 4, ...item } } }))
  }
  assert.throws(() => parseDirectoryLayout({ ...document(), items: { '../escape': { x: 1, y: 2, width: 3, height: 4 } } }))
})

test('stale ancestor batch and concurrent writes never overwrite newer Agent changes', async t => {
  const dir = await directory(t), child = join(dir, 'nested'); await fs.mkdir(child)
  assert.equal((await saveLayouts([dir, child].map(path => ({ path, expectedRevision: null, document: document() })))).ok, true)
  const root = await readLayout(dir), nested = await readLayout(child)
  const agent = { ...document(), title: 'Agent 修改' }
  await fs.writeFile(join(child, 'layout.json'), JSON.stringify(agent))
  const result = await saveLayouts([
    { path: dir, expectedRevision: root.revision, document: emptyLayout() },
    { path: child, expectedRevision: nested.revision, document: emptyLayout() },
  ])
  assert.equal(result.ok, false)
  assert.deepEqual((await readLayout(dir)).document, document())
  assert.deepEqual((await readLayout(child)).document, agent)
  const results = await Promise.all([1, 2].map(i => saveLayouts([{ path: dir, expectedRevision: root.revision, document: { ...document(), title: String(i) } }])))
  assert.equal(results.filter(r => r.ok).length, 1)
  assert.deepEqual((await fs.readdir(dir)).sort(), ['layout.json', 'nested'])
})

test('layout access rejects symlink metadata and escaping directories', async t => {
  const dir = await directory(t), outside = await directory(t)
  await fs.writeFile(join(outside, 'original.json'), '{}')
  await fs.symlink(join(outside, 'original.json'), join(dir, 'layout.json'))
  assert.ok((await readLayout(dir)).error)
  assert.equal((await saveLayouts([{ path: dir, expectedRevision: null, document: document() }])).ok, false)
  assert.equal(await fs.readFile(join(outside, 'original.json'), 'utf8'), '{}')
  await fs.symlink(outside, join(dir, 'escape'))
  await assert.rejects(layoutDirectoryInRoot(dir, join(dir, 'escape')))
  assert.equal(await layoutDirectoryInRoot(dir, dir), await fs.realpath(dir))
})

function node(parent: SpatialNode | null, x: number, y: number, w: number, h: number, scale = 1): SpatialNode {
  const n = { parent, pos: { x, y }, s: scale, width: w, height: h, children: [] as SpatialNode[] }
  parent?.children?.push(n); return n
}
test('eight resize handles anchor opposite sides in parent space without scaling contents', () => {
  const handles = frameHandles({ x: 10, y: 10, w: 400, h: 280 })
  assert.equal(new Set(handles.map(h => h.edge)).size, 8)
  assert.equal(resizeCursor('sw'), 'reverse')
  assert.equal(resizeCursor('ne'), 'reverse')
  for (const { edge } of handles) {
    const root = node(null, 0, 0, 1000, 700)
    const folder = node(root, 100, 120, 1000, 700, .4)
    node(folder, 180, 160, 300, 200)
    node(root, 510, 100, 300, 200)
    const before = snapshotGeometry(root)
    assert.equal(resizeFrame(folder, edge, 40, 20), false)
    const box = frameBox(folder)
    assert.equal(box.x, edge.includes('w') ? 140 : 100)
    assert.equal(box.y, edge.includes('n') ? 140 : 120)
    assert.equal(box.x + box.width, edge.includes('e') ? 540 : 500)
    assert.equal(box.y + box.height, edge.includes('s') ? 420 : 400)
    assert.deepEqual(folder.pos, { x: 100, y: 120 })
    assert.equal(folder.s, .4)
    assert.equal(expandFrame(folder), false)
    for (const [n, original] of before) if (n !== folder) assert.deepEqual(geometry(n), original)
  }
})

test('inward resize clamps to padded nested frames and retains positive origins on refresh', () => {
  const folder = node(null, 0, 0, 1000, 700)
  const nested = node(folder, 200, 170, 600, 400, .5)
  nested.originX = -40
  nested.originY = -20
  assert.equal(resizeFrame(folder, 'nw', 10000, 10000), true)
  assert.equal(folder.originX, 152)
  assert.equal(folder.originY, 104)
  assert.deepEqual(contentMinimum(folder), { width: 356, height: 284 })
  assert.equal(resizeFrame(folder, 'se', -10000, -10000), true)
  assert.equal(folder.width, 356)
  assert.equal(folder.height, 284)
  assert.equal(expandFrame(folder), false)
})

test('empty folder stays resizable at minimum extent and handles simplify when zoomed out', () => {
  const folder = node(null, 0, 0, 1000, 700)
  assert.equal(resizeFrame(folder, 'nw', 9999, 9999), true)
  assert.deepEqual([folder.width, folder.height], [240, 160])
  assert.equal(expandFrame(folder), false)
  assert.equal(resizeFrame(folder, 'w', -50, 10), false)
  assert.deepEqual([folder.width, folder.height], [290, 160])
  const edges = (w: number, h: number) => frameHandles({ x: 0, y: 0, w, h }).map(h => h.edge)
  assert.equal(edges(56, 40).length, 4)
  assert.deepEqual(edges(28, 20), ['se'])
  assert.deepEqual(edges(12, 8), [])
})

test('explicit arrange wraps using current width, retaining sizes, origins, layers and nested content', () => {
  const root = node(null, 0, 0, 2000, 1600)
  const folder = node(root, 100, 100, 700, 600, .5)
  folder.originX = -150; folder.originY = -80
  const sibling = node(root, 450, 100, 800, 600, .4)
  const a = node(folder, 100, 100, 600, 420, .5)
  const nested = node(a, 50, 75, 100, 100)
  const b = node(folder, 100, 100, 500, 300, .5)
  b.originX = -20; b.originY = -30; b.z = 8
  const c = node(folder, 100, 100, 400, 300, .5)
  const before = snapshotGeometry(root)
  arrangeChildren(folder)
  assert.equal(frameBox(a).y, frameBox(b).y)
  assert.ok(frameBox(b).x >= frameBox(a).x + frameBox(a).width)
  assert.ok(frameBox(c).y > frameBox(a).y + frameBox(a).height)
  for (const child of [a, b, c]) {
    const { x, y, ...size } = geometry(child), { x: oldX, y: oldY, ...oldSize } = before.get(child)!
    assert.deepEqual(size, oldSize)
  }
  assert.deepEqual(geometry(nested), before.get(nested))
  assert.deepEqual(geometry(sibling), before.get(sibling))
  // A wider frame changes only the packing coordinates on the next explicit arrange.
  setFrame(folder, 500, 300); arrangeChildren(folder)
  assert.equal(frameBox(a).y, frameBox(c).y)
  assert.equal(folder.width, 1000)
  assert.deepEqual(geometry(sibling), before.get(sibling))
})

test('folder header keeps screen height and action sizes through zoom and frame resizing', () => {
  const small = folderHeader({ x: 20, y: 80, w: 300, h: 200 }, 1200)!
  const large = folderHeader({ x: -100, y: 50, w: 1800, h: 900 }, 1200)!
  assert.equal(small.h, FOLDER_HEADER_HEIGHT)
  assert.equal(large.h, small.h)
  assert.deepEqual(large.actions.map(a => [a.w, a.h]), small.actions.map(a => [a.w, a.h]))
  assert.ok(large.actions.every(a => a.x >= 0 && a.x + a.w <= 1200))
  assert.equal(folderHeader({ x: 0, y: 0, w: 40, h: 30 }, 1200), null)
})
test('nested expansion permits overlap while preserving all sibling geometry and content', () => {
  const root = node(null, 0, 0, 1000, 700)
  const folder = node(root, 40, 80, 1000, 700, .4)
  const sibling = node(root, 480, 80, 1000, 700, .4)
  const image = node(folder, 80, 90, 300, 200)
  const other = node(sibling, 40, 80, 200, 100)
  const before = snapshotGeometry(root), siblingBefore = geometry(sibling), otherBefore = geometry(other)
  image.pos.x = 1300; bubbleLayout(image)
  assert.equal(folder.width, 1628)
  assert.ok(root.width >= folder.pos.x + folder.width * folder.s)
  assert.deepEqual(geometry(sibling), siblingBefore)
  assert.equal(geometry(sibling).width, siblingBefore.width)
  assert.equal(geometry(sibling).height, siblingBefore.height)
  assert.deepEqual(geometry(other), otherBefore)
  const expanded = folder.width
  image.pos.x = 80; bubbleLayout(image)
  assert.equal(folder.width, expanded, 'moving back does not implicitly shrink the container')
  restoreGeometry(before); assert.deepEqual(geometry(folder), before.get(folder))
  setFrame(folder, 600, 300)
  assert.equal(folder.s, .4); assert.equal(folder.width, 1500); assert.equal(folder.height, 750)
  assert.deepEqual(geometry(image), before.get(image), 'resize adds space without scaling contents')
  setFrame(folder, 1, 1)
  assert.ok(folder.width >= image.pos.x + image.width + 28)
})

test('saved layouts survive new files, atomic replacement and id-based rename', () => {
  const parent = node(null, 0, 0, 1000, 700)
  const a = Object.assign(node(parent, 0, 0, 1000, 700), { name: 'renamed.png', entry: { id: 'same' } })
  const b = Object.assign(node(parent, 0, 0, 1000, 700), { name: 'new.png', entry: { id: 'new' } })
  const doc = { ...emptyLayout(), items: { 'before.png': { x: 50, y: 100, width: 450, height: 315, scale: .45, id: 'same' } } }
  applyDirectoryLayout([a, b], planMap([1, 1]), doc)
  assert.deepEqual(geometry(a), { x: 50, y: 100, width: 450, height: 315, scale: .45, originX: 0, originY: 0, z: 0 })
  assert.ok(b.pos.y >= 443)
  const roundTrip = geometry(a); assignGeometry(a, roundTrip); assert.deepEqual(geometry(a), roundTrip)
})

test('negative coordinates expand nested frames left/up without rebasing other contents', async t => {
  const root = node(null, 0, 0, 1000, 700)
  const folder = node(root, 40, 80, 1000, 700, .4)
  const image = node(folder, 80, 90, 300, 200)
  const stationary = node(folder, 450, 200, 200, 100)
  const original = snapshotGeometry(root), stable = geometry(stationary)
  image.pos = { x: -800, y: -600 }; bubbleLayout(image)
  assert.equal(folder.originX, -828); assert.equal(folder.originY, -656)
  assert.ok(root.originX! < 0 && root.originY! < 0)
  assert.equal(folder.pos.x, 40, 'the content coordinate origin stays fixed')
  assert.equal(folder.pos.y, 80)
  assert.deepEqual(geometry(stationary), stable, 'untouched contents must not jump when the border moves')
  const bounds = geometry(folder)
  assert.equal(bounds.width, (1000 + 828) * .4)
  assert.equal(bounds.height, (700 + 656) * .4)
  // A valid negative frame survives the actual filesystem contract.
  const dir = await directory(t)
  const doc = { ...emptyLayout(), canvas: { x: root.originX, y: root.originY, width: root.width, height: root.height }, items: { folder: bounds } }
  assert.equal((await saveLayouts([{ path: dir, expectedRevision: null, document: doc }])).ok, true)
  assert.deepEqual((await readLayout(dir)).document, doc)
  restoreGeometry(original)
  assert.deepEqual(geometry(folder), original.get(folder))
  assert.equal(root.originX, 0); assert.equal(root.originY, 0)
})

test('month view layouts validate and round-trip without treating group labels as paths', async t => {
  const dir = await directory(t), label = '2026-03 (1/2)'
  const view = { ...emptyLayout(), grouping: { mode: 'month' as const, groups: {
    [label]: { x: 80, y: 90, width: 300, height: 210, scale: .3, items: document().items },
  } } }
  assert.deepEqual(parseDirectoryLayout(view), view)
  assert.equal((await saveLayouts([{ path: dir, expectedRevision: null, document: view }])).ok, true)
  assert.deepEqual((await readLayout(dir)).document, view)
  assert.deepEqual(await fs.readdir(dir), ['layout.json'], 'no month folders are created')
  assert.throws(() => parseDirectoryLayout({ ...view, grouping: { mode: 'month', groups: { [label]: { ...view.grouping.groups[label], width: NaN } } } }))
  assert.throws(() => parseDirectoryLayout({ ...view, grouping: { mode: 'month', groups: { [label]: { ...view.grouping.groups[label], items: { '../outside': document().items['照片.png'] } } } } }))
})

test('undo removes only the exact generated layout and leaves unrelated JSON untouched', async t => {
  const path = await directory(t)
  const saved = await saveLayouts([{ path, expectedRevision: null, document: document() }])
  assert.ok(saved.ok)
  const expectedRevision = saved.snapshots[0].snapshot.revision!
  assert.equal((await saveLayouts([{ path, expectedRevision: 'stale', document: null }])).ok, false)
  assert.deepEqual((await readLayout(path)).document, document())
  assert.equal((await saveLayouts([{ path, expectedRevision, document: null }])).ok, true)
  assert.deepEqual(await fs.readdir(path), [])
  await fs.writeFile(join(path,'layout.json'), '{"ordinary":true}')
  assert.equal((await saveLayouts([{ path, expectedRevision: (await readLayout(path)).revision!, document: null }])).ok, false)
  assert.equal(await fs.readFile(join(path,'layout.json'),'utf8'), '{"ordinary":true}')
})
