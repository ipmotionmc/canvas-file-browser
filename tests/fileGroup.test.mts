import { createCanvasGroup, dissolveFolder, undoCanvasTransfer, redoCanvasTransfer, replaceTransferId, moveCanvasEntries, liftItem } from '../src/core/canvasGroups.ts'
import { emptyLayout, missingLayout, type LayoutWrite } from '../src/core/directoryLayout.ts'
import { groupBarPosition, nodeToolsPosition, selectionFocusArea, selectionOffsets } from '../src/renderer/src/canvas/selectionLayout.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { groupEntries, undoGroup } from '../src/core/fileGroup.ts'
import { CLOUD_ROOT as root } from '../src/core/cloud.ts'
import { Storage, openStore } from '../services/workspace/storage.ts'
import { Marquee } from '../src/renderer/src/canvas/marquee.ts'

test('single selection tools avoid folder titles, captions and the lower dock', () => {
  const frame = { x: 120, y: 150, w: 200, h: 130 }
  const title = { x: 30, y: 112, w: 200, h: 22 }
  const bar = nodeToolsPosition(frame, 520, 600, 320, 40, 'actions', [title])
  assert.ok(bar.y + 40 < title.y)
  const below = nodeToolsPosition({ ...frame, y: 12 }, 520, 600, 320, 40, 'actions', [])
  assert.ok(below.y > 12 + frame.h + 22)
  const alternate = nodeToolsPosition(frame, 520, 600, 320, 40, 'actions', [], rect => rect.y < frame.y)
  assert.ok(alternate.y > frame.y + frame.h + 22)
  const blocked = nodeToolsPosition(frame, 520, 600, 320, 40, 'actions', [], () => true)
  assert.ok(blocked.y + 40 < frame.y)
  const both = nodeToolsPosition(frame, 520, 600, 320, 40, 'above', [], () => true)
  assert.ok(both.y + 40 <= frame.y, 'above its card while the prompt is open below')
  assert.equal(nodeToolsPosition({ ...frame, y: 12 }, 520, 600, 320, 40, 'above', []).y, 10)
  const summary = nodeToolsPosition(frame, 520, 600, 320, 80, 'summary', [])
  assert.equal(summary.y, frame.y + frame.h + 10)
  assert.ok(nodeToolsPosition({ ...frame, y: 400 }, 520, 600, 320, 80, 'summary', []).y < 400)
  // A finished prompt opens under its card, clear of the caption, and stays above the dock.
  const prompt = nodeToolsPosition(frame, 1200, 800, 680, 260, 'detail', [])
  assert.equal(prompt.y, frame.y + frame.h + 32)
  const tall = nodeToolsPosition(frame, 1200, 600, 680, 420, 'detail', [])
  assert.equal(tall.y + 420, 528)
  const narrow = nodeToolsPosition(frame, 320, 480, 300, 380, 'detail', [])
  assert.ok(narrow.x >= 10 && narrow.x + 300 <= 310 && narrow.y + 380 <= 408)
})

function fixture(t: import('node:test').TestContext) {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const store = new Storage(db, 'a')
  for (const name of ['镜头.csv', '镜头.csv.schema.json', '片段.mp4', '海报.png'])
    store.upload(root, name, Buffer.from(name))
  const host = {
    readLayout: async (path: string) => store.readLayout(path),
    saveLayouts: async (writes: LayoutWrite[]) => store.saveLayouts(writes),
    list: async (path: string) => store.list(path),
    mkdir: async (path: string, name: string) => store.mkdir(path, name),
    move: async (path: string, dir: string, name: string) => store.move(path, dir, name),
    rmdirEmpty: async (path: string) => store.rmdirEmpty(path),
  }
  const entries = store.list(root).filter((e) => e.name.endsWith('.mp4') || e.name.endsWith('.csv'))
  return { host, entries, store }
}

test('a group is a folder with original identities and CSV schema, undo preserves later additions', async (t) => {
  const { host, entries, store } = fixture(t)
  const g = await groupEntries(host, entries, '分镜')
  assert.equal(g.members.length, 3)
  assert.equal(store.list(root).length, 2)
  for (const e of entries) assert.ok(store.list(g.folder.path).some((item) => item.id === e.id))
  store.upload(g.folder.path, '新文件.txt', Buffer.from('hello'))
  assert.equal(await undoGroup(host, g), false)
  assert.deepEqual(
    store.list(g.folder.path).map((e) => e.name),
    ['新文件.txt']
  )
  assert.equal(store.list(root).length, 5)
})
test('failed group rolls back earlier moves without overwriting the destination', async (t) => {
  const { host, entries, store } = fixture(t)
  const initial = store.list(root).map((e) => e.id)
  const move = host.move
  let calls = 0
  host.move = async (...args) => (++calls === 2 ? { ok: false, error: '故障' } : move(...args))
  await assert.rejects(groupEntries(host, entries, '影片'), /故障/)
  assert.deepEqual(
    store.list(root).map((e) => e.id),
    initial
  )
})
test('undo refuses a conflicting filename before moving any group member', async (t) => {
  const { host, entries, store } = fixture(t)
  const group = await groupEntries(host, entries, '镜头')
  store.upload(root, entries[1].name, Buffer.from('new'))
  await assert.rejects(undoGroup(host, group), /同名/)
  assert.equal(store.list(group.folder.path).length, 3)
})
test('mixed directories, stale selections and active generation fail before mkdir', async (t) => {
  const { host, entries, store } = fixture(t)
  await assert.rejects(
    groupEntries(host, [entries[0], { ...entries[1], path: root + '/子目录/a' }], '混合'),
    /同一文件夹/
  )
  await assert.rejects(groupEntries(host, [entries[0], { ...entries[1], id: 'replaced' }], '混合'), /变化/)
  const list = host.list
  host.list = async (path) =>
    (await list(path)).map((e) => (e.id === entries[0].id ? { ...e, seed: { state: 'running', phase: '生成中' } } : e))
  await assert.rejects(groupEntries(host, entries, '混合'), /生成任务/)
  assert.equal(store.list(root).length, 4)
})
test('reverse marquee selects only intersecting siblings and modifier clicks toggle individually', () => {
  const hits = ['a', 'b', 'nested', 'off'].map((node, i) => ({ node, sx: 10 + i * 20, sy: 10, sw: 10, sh: 10 }))
  const previous = new Set(['off'])
  const box = new Marquee<string>({ x: 60, y: 25 }, 'root', null, false)
  const selected = box.collect({ x: 15, y: 5 }, hits, previous, (n) => n !== 'nested')
  assert.deepEqual([...selected], ['a', 'b'])
  assert.deepEqual([...previous], ['off'])
  const click = new Marquee({ x: 10, y: 10 }, 'root', 'a', true)
  assert.deepEqual([...click.collect({ x: 11, y: 12 }, hits, selected, () => true)], ['b'])
})

function canvas(t: import('node:test').TestContext) {
  const { host, entries, store } = fixture(t)
  const view = emptyLayout()
  for (const [i, e] of store.list(root).entries())
    view.items[e.name] = {
      id: e.id,
      x: i * 240 - 520,
      y: i * 135 - 120,
      scale: 0.25,
      originX: -12,
      originY: 35,
      width: 195,
      height: 117,
      z: i,
      note: 'custom',
    }
  const dir = { path: root, view, snapshot: missingLayout() }
  const placement = { dir, margin: { side: 28, top: 60, bottom: 32 } }
  return { host, entries, store, view, placement }
}

test('group and dissolve round-trip real geometry including negative origins, sidecars and custom fields', async (t) => {
  const { host, entries, store, view, placement } = canvas(t)
  const group = await createCanvasGroup(host, entries, '镜头', placement)
  const folder = store.list(root).find((e) => e.path === group.to)!
  const parent = store.readLayout(root),
    child = store.readLayout(group.to)
  assert.deepEqual(Object.keys(parent.document!.items).sort(), ['海报.png', '镜头'])
  assert.deepEqual(parent.document!.items['海报.png'], view.items['海报.png'])
  for (const [name, item] of Object.entries(child.document!.items)) {
    assert.deepEqual(liftItem(parent.document!.items[folder.name], item), view.items[name])
  }
  const dissolved = await dissolveFolder(
    host,
    folder,
    { path: root, snapshot: parent, view: parent.document! },
    { path: group.to, snapshot: child, view: child.document! }
  )
  assert.equal(dissolved.removed, true)
  assert.deepEqual(store.readLayout(root).document!.items, view.items)
  const restored = await undoCanvasTransfer(host, dissolved)
  assert.ok(restored.created)
  assert.deepEqual(store.readLayout(group.to).document, child.document)
  await undoCanvasTransfer(host, replaceTransferId(group, group.folder!.id, restored.created!.id))
  assert.deepEqual(store.readLayout(root), missingLayout())
  assert.equal(store.list(root).length, 4)
})
test('layout write failure restores the physical files, including companion files', async (t) => {
  const { host, entries, store, placement } = canvas(t)
  const before = store.list(root).map((e) => e.id)
  host.saveLayouts = async () => ({ ok: false, error: '保存失败' })
  await assert.rejects(createCanvasGroup(host, entries, '镜头', placement), /保存失败/)
  assert.deepEqual(
    store.list(root).map((e) => e.id),
    before
  )
  assert.equal(store.readLayout(root).document, null)
})
test('a concurrent edit blocks undo before any member or metadata is touched', async (t) => {
  const { host, entries, store, placement } = canvas(t)
  const group = await createCanvasGroup(host, entries, '镜头', placement)
  const child = store.readLayout(group.to)
  const updated = { ...child.document!, note: 'Agent' }
  store.saveLayouts([{ path: group.to, document: updated, expectedRevision: child.revision }])
  await assert.rejects(undoCanvasTransfer(host, group), /布局已更新/)
  assert.deepEqual(store.readLayout(group.to).document, updated)
  assert.equal(store.list(group.to).length, 3)
})
test('group actions follow the dashed frame and change sides only when space runs out', () => {
  const frame = { x: 230, y: 160, w: 300, h: 150 }
  const place = (rect: typeof frame) => groupBarPosition(rect, 800, 600, 360, 42, 48)
  assert.deepEqual(place(frame), { x: 200, y: 108, openDown: false })
  assert.deepEqual(place({ ...frame, y: 20 }), { x: 200, y: 180, openDown: true })
  assert.equal(place({ ...frame, x: -80 }).x, 10)
  assert.equal(place({ ...frame, x: 650 }).x, 430)
  assert.equal(place({ ...frame, y: 20, h: 600 }).y, 10)
  assert.deepEqual(groupBarPosition(frame, 320, 460, 308, 75), { x: 6, y: 75, openDown: false })
  assert.equal(groupBarPosition(undefined, 800, 600, 360, 42).y, 486)
  const area = selectionFocusArea(800, 600, 75)
  assert.equal(area.y, 101)
  assert.equal(area.y + area.h, 522)
})

test('alignment and spacing use visible bounds, stable ordering, and a minimum gap', () => {
  const boxes = [
    { x: 80, y: 130, w: 20, h: 10 },
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 25, y: 40, w: 30, h: 10 },
  ]
  assert.deepEqual(
    selectionOffsets(boxes, 'horizontal', 8).map((o) => o.x),
    [0, 0, 5]
  )
  assert.deepEqual(
    selectionOffsets(boxes, 'vertical', 20).map((o) => o.y),
    [0, 0, 25]
  )
  assert.deepEqual(
    selectionOffsets(boxes, 'top', 20).map((o) => o.y),
    [-130, 0, -40]
  )
  assert.deepEqual(
    selectionOffsets(boxes, 'left', 20).map((o) => o.x),
    [-80, 0, -25]
  )
  assert.deepEqual(
    selectionOffsets(boxes, 'horizontal', 60).map((o) => o.x),
    [80, 0, 45]
  )
})

test('alignment separates overlapping cards and preserves existing larger gaps', () => {
  const boxes = [
    { x: 5, y: 10, w: 60, h: 80 },
    { x: 10, y: 15, w: 90, h: 50 },
    { x: 250, y: 250, w: 80, h: 90 },
  ]
  assert.deepEqual(selectionOffsets(boxes, 'top', 8), [
    { x: 0, y: 0 }, { x: 63, y: -5 }, { x: 0, y: -240 },
  ])
  assert.deepEqual(selectionOffsets(boxes, 'left', 8), [
    { x: 0, y: 0 }, { x: -5, y: 83 }, { x: -245, y: 0 },
  ])
})

test('invalid group names explain the problem before creating a folder', async (t) => {
  const { host, entries } = fixture(t)
  await assert.rejects(groupEntries(host, entries, '旅行/素材'), /不能包含「[/]」/)
  await assert.rejects(groupEntries(host, entries, '.隐藏'), /以点开头/)
})

test('redo recreates the exact group and layout, with sidecars, and can be undone again', async t => {
  const { host, entries, store, placement } = canvas(t)
  const group = await createCanvasGroup(host, entries, '镜头', placement)
  const child = store.readLayout(group.to).document
  await undoCanvasTransfer(host, group)
  const replay = await redoCanvasTransfer(host, group)
  const folder = store.list(root).find(e => e.path === replay.to)!
  assert.equal(replay.folder!.id, folder.id)
  assert.deepEqual(store.readLayout(replay.to).document, child)
  assert.equal(store.list(replay.to).length, 3)
  const parent = store.readLayout(root)
  const dissolved = await dissolveFolder(host, folder,
    { path: root, snapshot: parent, view: parent.document! },
    { path: replay.to, snapshot: store.readLayout(replay.to), view: child! })
  const { created } = await undoCanvasTransfer(host, dissolved)
  const rebound = replaceTransferId(dissolved, folder.id, created!.id)
  const again = await redoCanvasTransfer(host, rebound)
  assert.ok(again.removed)
  assert.equal(store.list(root).length, 4)
  const restored = await undoCanvasTransfer(host, again)
  await undoCanvasTransfer(host, replaceTransferId(replay, folder.id, restored.created!.id))
  assert.deepEqual(store.readLayout(root), missingLayout())
})

test('redo refuses a newly occupied group name or changed layout and leaves files in place', async t => {
  const { host, entries, store, placement } = canvas(t)
  const group = await createCanvasGroup(host, entries, '镜头', placement)
  await undoCanvasTransfer(host, group)
  await host.mkdir(root, '镜头')
  await assert.rejects(redoCanvasTransfer(host, group), /占用/)
  assert.equal(store.list(root).length, 5)
  await host.rmdirEmpty(group.to)
  await host.saveLayouts([{ path: root, expectedRevision: null, document: emptyLayout() }])
  await assert.rejects(redoCanvasTransfer(host, group), /布局已更新/)
  assert.equal(store.list(root).length, 4)
})

test('redo a move checks member identities and refuses new sidecars', async t => {
  const { host, entries, store } = fixture(t)
  const dest = await host.mkdir(root, '素材')
  assert.ok(dest.ok)
  const moved = await moveCanvasEntries(host, entries, dest.path)
  await undoCanvasTransfer(host, moved)
  const replay = await redoCanvasTransfer(host, moved)
  assert.equal(store.list(dest.path).length, 3)
  await undoCanvasTransfer(host, replay)
  const shadow = { ...replay, members: replay.members.filter(entry => !entry.name.endsWith('.json')) }
  await assert.rejects(redoCanvasTransfer(host, shadow), /配套文件/)
  assert.equal(store.list(dest.path).length, 0)
})

test('selection bar clears titles only along its horizontal footprint', () => {
  const frame = { x: 230, y: 160, w: 300, h: 150 }
  const title = { x: 220, y: 106, w: 310, h: 24 }
  const place = (x: number) => groupBarPosition(frame, 800, 600, 360, 42, 0, [{ ...title, x }])
  assert.equal(place(220).y + 42, title.y - 4)
  assert.equal(place(590).y, 108)
})
