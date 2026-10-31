import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyLayout, parseDirectoryLayout } from '../src/core/directoryLayout.ts'
import { readLayout, saveLayouts, layoutDirectoryInRoot } from '../src/main/layoutRepository.ts'
import { bubbleLayout, geometry, assignGeometry, snapshotGeometry, restoreGeometry, setFrame, applyDirectoryLayout, type SpatialNode } from '../src/renderer/src/canvas/spatialLayout.ts'
import { planMap } from '../src/renderer/src/canvas/layout.ts'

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
test('nested expansion pushes siblings without changing their dimensions or child coordinates', () => {
  const root = node(null, 0, 0, 1000, 700)
  const folder = node(root, 40, 80, 1000, 700, .4)
  const sibling = node(root, 480, 80, 1000, 700, .4)
  const image = node(folder, 80, 90, 300, 200)
  const other = node(sibling, 40, 80, 200, 100)
  const before = snapshotGeometry(root), siblingBefore = geometry(sibling), otherBefore = geometry(other)
  image.pos.x = 1300; bubbleLayout(image)
  assert.equal(folder.width, 1628)
  assert.ok(root.width >= folder.pos.x + folder.width * folder.s)
  assert.ok(sibling.pos.x !== siblingBefore.x || sibling.pos.y !== siblingBefore.y)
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
  assert.deepEqual(geometry(a), { x: 50, y: 100, width: 450, height: 315, scale: .45, originX: 0, originY: 0 })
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
