import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { CanvasEngine, type Callbacks } from '../src/renderer/src/canvas/engine.ts'
import type { Entry, FileSource, DirectoryChange } from '../src/core/types.ts'

// Exercise the real loading/reconciliation engine; drawing and OS input are idle.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { devicePixelRatio: 1 }),
  document: { createElement: () => ({ pause() {}, load() {}, removeAttribute() {} }) },
  ResizeObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
  matchMedia: () => ({ matches: true }),
})

const root: Entry = { id: 'root', path: '/project', name: 'project', kind: 'dir', size: 0, mtime: 1 }
const file: Entry = { id: 'image', path: '/project/photo.png', name: 'photo.png', kind: 'file', fileType: 'image', size: 10, mtime: 1 }
const callbacks: Callbacks = {
  onPath() {}, onStats() {}, onOpen() {}, onSelect() {}, onMove() {}, onNotice() {}, onFocus() {}, onContextMenu() {},
}

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 2000
  while (!predicate() && Date.now() < deadline) await delay(20)
  assert.ok(predicate())
}

function fixture(onSelect: Callbacks['onSelect'] = () => {}, extra: Partial<Callbacks> = {}, size = { width:1400, height:900 }) {
  let entries: Entry[] = [file]
  let listener: ((event: DirectoryChange) => void) | null = null
  const source: FileSource = {
    root: async () => root, list: async () => entries,
    thumbnail: async () => null, contentUrl: entry => entry.path,
    watchDirectories: async () => {},
    onDirectoryChange: callback => { listener = callback; return () => { listener = null } },
  }
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: size.width, clientHeight: size.height,
    classList: { contains: () => false, toggle() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    getContext: () => new Proxy({ measureText: (text: string) => ({ width: text.length * 7 }) }, {
      get: (target, key) => key in target ? target[key as keyof typeof target] : () => {},
    }),
  }) as unknown as HTMLCanvasElement
  const engine = new CanvasEngine(canvas, source, { ...callbacks, ...extra, onSelect })
  return { engine, source, canvas, entries: (next: Entry[]) => { entries = next }, changed: () => listener?.({ root: root.path, paths: [root.path] }) }
}

test('context menus distinguish a directory background from folder and file targets', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null
  let context: Parameters<Callbacks['onContextMenu']>[0] | undefined
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture(entry => { selected = entry }, { onContextMenu: ctx => { context = ctx } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const doc = { ...file, name: 'script.pdf', path: '/project/script.pdf', fileType: 'doc' as const }
  f.entries([doc])
  f.engine.setRoot(root); await f.engine.refreshLoaded(); render(performance.now())
  const r = f.engine.rectOf(root.path)!, item = f.engine.rectOf(doc.path)!
  const rightClick = (x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event('contextmenu', { cancelable: true }), { button: 2, clientX: x, clientY: y }))
  rightClick(item.x + item.w / 2, item.y + item.h / 2)
  assert.equal(selected?.path, doc.path)
  assert.equal(context?.target?.path, doc.path)
  rightClick(r.x + 15, r.y + r.h - 15)
  assert.equal(selected, null, 'empty space must not select the whole directory')
  assert.equal(context?.target, null)
  assert.equal(context?.dir.path, root.path, 'create and paste still have the correct directory')
  f.engine.selectEntry(root)
  assert.equal(selected?.path, root.path, 'explicit details can select a directory without flying to it')
  rightClick(r.x + 20, r.y + 10)
  assert.equal(context?.target?.path, root.path)
})

test('back and forward restore exact views, discard deleted destinations and reset on a new root', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const a = { ...root, id: 'a', name: 'a', path: '/project/a', childCount: 0 }
  const b = { ...root, id: 'b', name: 'b', path: '/project/b', childCount: 0 }
  let dirs = [a, b]
  f.source.list = async path => path === root.path ? dirs : []
  const frame = async () => { await delay(3); render(performance.now()) }
  const rect = () => { const r = f.engine.rectOf(root.path)!; return [r.x, r.y, r.w, r.h] }
  const same = (expected: number[]) => rect().forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-7))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  const start = rect()
  await f.engine.reveal(a.path); await frame()
  f.engine.zoomBy(1.25); await frame()
  const aView = rect()
  await f.engine.reveal(b.path); await frame()
  const bView = rect()
  f.engine.back(); await frame(); same(aView)
  f.engine.forward(); await frame(); same(bView)
  f.engine.back(); await frame(); same(aView)
  f.engine.overview(); await frame(); same(start)
  assert.equal(f.engine.navigation.canForward, false)
  // Removing a directory must not leave a traversable stale node in history.
  dirs = [b]; await f.engine.refreshLoaded()
  f.engine.back(); await frame(); same(start)
  f.engine.setRoot({ ...root, id: 'other', path: '/other', name: 'other' })
  assert.equal(f.engine.navigation.canBack, false)
  assert.equal(f.engine.navigation.canForward, false)
})

test('reviewing multiple Agent deliveries restores the original view and survives a root change', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const a = { ...root, id: 'a', name: 'a', path: '/project/a', childCount: 0 }
  const b = { ...root, id: 'b', name: 'b', path: '/project/b', childCount: 0 }
  f.source.list = async path => path === root.path ? [a, b] : []
  const frame = async () => { await delay(3); render(performance.now()) }
  const rect = () => { const r = f.engine.rectOf(root.path)!; return [r.x, r.y, r.w, r.h] }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  f.engine.bottomInset = 220
  f.engine.overview(); await frame()
  const fitted = rect()
  assert.ok(fitted[1] >= 84 && fitted[1] + fitted[3] <= 900 - 220 - 80, 'directory fits above the Agent composer')
  f.engine.zoomBy(1.25); await frame()
  const origin = rect()
  f.engine.beginDeliveryReview(); await f.engine.reveal(a.path); await frame()
  f.engine.beginDeliveryReview(); await f.engine.reveal(b.path); await frame()
  f.engine.endDeliveryReview(); await frame()
  rect().forEach((value, i) => assert.ok(Math.abs(value - origin[i]) < 1e-7))
  f.engine.beginDeliveryReview()
  f.engine.setRoot({ ...root, id: 'other', path: '/other', name: 'other' })
  f.engine.endDeliveryReview(); await f.engine.refreshLoaded(); await frame()
  assert.equal(f.engine.navigation.dir?.path, '/other')
})

test('path navigation frames visible media rather than its padded slot and preserves exact back navigation', async t => {
  const { entryRevision } = await import('../src/core/types.ts')
  const oldRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(entry => { selected = entry })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = oldRaf })
  const panorama = { ...file, id: 'panorama', name: 'panorama.png', path: '/project/panorama.png' }
  f.entries([file, panorama])
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  const internal = f.engine as unknown as { root: import('../src/renderer/src/canvas/engine.ts').Node }
  const nodes = internal.root.children!
  for (const node of nodes) {
    node.s = .1; node.width = 1000; node.height = 700
    node.mediaSize = { revision: entryRevision(node.entry!), width: node.entry!.id === file.id ? 100 : 6000, height: node.entry!.id === file.id ? 6000 : 100 }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  await frame()
  const before = f.engine.rectOf(root.path)!
  for (const entry of [file, panorama]) {
    assert.equal(await f.engine.reveal(entry.path), null); await frame()
    assert.equal(selected?.path, entry.path)
    const rect = f.engine.rectOf(entry.path)!
    assert.ok(Math.abs(Math.max(rect.w, rect.h) - 320) < .01)
    assert.ok(Math.abs(rect.x + rect.w / 2 - 700) < .01)
    assert.ok(rect.y >= 84 && rect.labelY! + 18 <= 812, 'picture and filename clear the top bar and bottom dock')
  }
  f.engine.back(); await frame()
  assert.equal(selected?.path, file.path)
  f.engine.back(); await frame()
  const after = f.engine.rectOf(root.path)!
  for (const key of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(after[key] - before[key]) < 1e-7)
})

test('an unvisited image is measured before path focus and a root switch cancels the pending jump', async t => {
  const oldRaf = globalThis.requestAnimationFrame, oldBitmap = globalThis.createImageBitmap
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  globalThis.createImageBitmap = (async () => ({ width: 100, height: 6000, close() {} })) as typeof createImageBitmap
  const f = fixture(entry => { selected = entry })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = oldRaf; globalThis.createImageBitmap = oldBitmap })
  const requests: ((blob: Blob | null) => void)[] = []
  f.source.thumbnail = () => new Promise(resolve => requests.push(resolve))
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  const pending = f.engine.reveal(file.path)
  await until(() => requests.length === 1)
  assert.equal(selected, null, 'no premature camera jump using placeholder dimensions')
  requests[0](new Blob(['portrait'])); await pending
  await delay(3); render(performance.now())
  const r = f.engine.rectOf(file.path)!
  assert.ok(Math.abs(r.h - 320) < .01)
  assert.ok(Math.abs(r.y + r.h / 2 - 437) < .01)
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  const abandoned = f.engine.reveal(file.path)
  await until(() => requests.length === 2)
  f.engine.setRoot({ ...root, id: 'other', name: 'other', path: '/other' })
  await abandoned
  requests[1](new Blob(['late'])); await delay(3)
  assert.equal(selected, null)
  assert.equal(f.engine.navigation.canBack, false)
})

test('single-click selects a folder, double-click enters, and closing a text preview restores the map', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let selected: Entry | null = null, focused: Entry | null = null
  const f = fixture(entry => { selected = entry }, { onFocus: entry => { focused = entry } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'nested', name: 'nested', path: '/project/nested', childCount: 1 }
  const doc: Entry = { ...file, name: 'notes.txt', path: '/project/nested/notes.txt', fileType: 'text' }
  f.source.list = async path => path === root.path ? [folder] : [doc]
  const frame = async () => { await delay(3); render(performance.now()) }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  const r = f.engine.rectOf(folder.path)!
  const click = () => {
    for (const type of ['pointerdown', 'pointerup']) {
      f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: r.x + 18, clientY: r.y + 10 }))
    }
  }
  click()
  assert.equal(selected?.path, folder.path)
  assert.equal(f.engine.navigation.moving, false)
  click(); await frame()
  assert.equal(f.engine.currentDir()?.path, folder.path)
  assert.equal(selected, null)
  await f.engine.refreshLoaded()
  const before = f.engine.rectOf(root.path)!
  f.engine.previewPath(doc.path); await frame()
  assert.equal(focused?.path, doc.path)
  assert.equal(f.engine.currentDir()?.path, folder.path)
  f.engine.closeReader(); await frame()
  assert.equal(focused, null)
  const after = f.engine.rectOf(root.path)!
  assert.ok(Math.abs(after.w - before.w) < 1e-7 && Math.abs(after.x - before.x) < 1e-7)
})

test('zoom navigation returns to the same global view and uses the visible directory for file actions', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder: Entry = { ...root, id: 'nested', name: 'nested', path: '/project/nested', childCount: 1 }
  f.source.list = async path => path === root.path ? [folder] : [{ ...file, fileType: 'doc', path: '/project/nested/notes.pdf', name: 'notes.pdf' }]
  const frame = async () => { await delay(3); render(performance.now()) }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  const overview = f.engine.rectOf(root.path)!
  await f.engine.reveal(folder.path); await frame()
  assert.equal(f.engine.currentDir()?.path, folder.path)
  const beforeZoom = f.engine.rectOf(folder.path)!.w
  f.engine.zoomBy(1.5); await frame()
  assert.ok(f.engine.rectOf(folder.path)!.w > beforeZoom)
  f.engine.overview(); await frame()
  assert.equal(f.engine.currentDir()?.path, root.path)
  assert.ok(Math.abs(f.engine.rectOf(root.path)!.w - overview.w) < 1e-8)
  assert.ok(Math.abs(f.engine.rectOf(root.path)!.x - overview.x) < 1e-8)
})

test('filesystem updates preserve the camera and selection across an atomic save', async t => {
  let selected: Entry | null = null
  const f = fixture(entry => { selected = entry })
  t.after(() => f.engine.dispose())
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  f.engine.previewPath(file.path)
  const before = f.engine.rectOf(file.path)
  const updated = { ...file, id: 'replaced-inode', mtime: 2, size: 20 }
  f.entries([updated]); f.changed()
  await until(() => selected?.id === updated.id)
  assert.deepEqual(f.engine.rectOf(file.path), before)
  f.entries([]); f.changed()
  await until(() => f.engine.rectOf(file.path) === null)
  assert.equal(selected, null)
})

test('a late read from the previous root cannot replace the current directory', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  let release!: (entries: Entry[]) => void
  let started = false
  f.source.list = path => path === root.path
    ? new Promise(resolve => { release = resolve; started = true })
    : Promise.resolve([{ ...file, id: 'new', path: '/other/new.png', name: 'new.png' }])
  const pending = f.engine.refresh([root.path])
  await until(() => started)
  f.engine.setRoot({ ...root, id: 'other', path: '/other', name: 'other' })
  await f.engine.refreshLoaded()
  release([file]); await pending
  assert.equal(f.engine.rectOf(file.path), null)
  assert.ok(f.engine.rectOf('/other/new.png'))
})

test('a newer refresh wins when reads finish out of order', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  let release!: (entries: Entry[]) => void
  let started = false
  f.source.list = () => new Promise(resolve => { release = resolve; started = true })
  const stale = f.engine.refresh([root.path]); await until(() => started)
  f.source.list = async () => [{ ...file, path: '/project/new.png', name: 'new.png' }]
  await f.engine.refresh([root.path])
  release([file]); await stale
  assert.equal(f.engine.rectOf(file.path), null)
  assert.ok(f.engine.rectOf('/project/new.png'))
})

test('updates wait during rename, and unreadable directories recover', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  f.engine.updatesPaused = true
  f.entries([]); f.changed(); await delay(180)
  assert.ok(f.engine.rectOf(file.path))
  f.engine.updatesPaused = false
  await until(() => f.engine.rectOf(file.path) === null)
  f.source.list = async () => { throw new Error('temporarily missing') }
  assert.equal(await f.engine.refreshLoaded(), false)
  f.source.list = async () => [file]
  assert.equal(await f.engine.refreshLoaded(), true)
  assert.ok(f.engine.rectOf(file.path))
})

test('layout drag bubbles, persists only affected directories, reloads and undoes without moving files', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let diskMoves = 0
  const f = fixture(() => {}, { onMove: () => { diskMoves++ } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'nested', name: 'nested', path: '/project/nested', childCount: 1 }
  const sibling = { ...folder, id: 'sibling', name: 'sibling', path: '/project/sibling' }
  const child = { ...file, fileType: 'doc' as const, path: folder.path + '/photo.png' }
  const snapshots = new Map<string, import('../src/core/directoryLayout.ts').LayoutSnapshot>([
    [root.path, { revision: 'root-v1', document: { ...emptyLayout(), items: {
      nested: { x: 40, y: 100, width: 400, height: 280, scale: .4 },
      sibling: { x: 500, y: 100, width: 350, height: 245, scale: .35 },
    } } }],
    [folder.path, { revision: 'nested-v1', document: { ...emptyLayout(), items: { [child.name]: { x: 60, y: 90, width: 300, height: 210, scale: .3 } } } }],
  ])
  let writes: string[] = []
  f.source.list = async path => path === root.path ? [folder, sibling] : path === folder.path ? [child] : []
  f.source.readLayout = async path => structuredClone(snapshots.get(path) ?? missingLayout())
  f.source.saveLayouts = async changes => {
    writes = changes.map(w => w.path)
    for (const w of changes) assert.equal(w.expectedRevision, snapshots.get(w.path)?.revision ?? null)
    const saved = changes.map(w => ({ path: w.path, snapshot: { document: structuredClone(w.document), revision: Math.random().toString() } }))
    saved.forEach(s => snapshots.set(s.path, s.snapshot))
    return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    pointer('pointerdown', from.x, from.y); pointer('pointermove', to.x, to.y); await frame(); pointer('pointerup', to.x, to.y)
    await until(() => !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  await f.engine.reveal(folder.path); await frame(); await f.engine.refreshLoaded(); await frame()
  await f.engine.setLayoutMode(true)
  const before = f.engine.rectOf(folder.path)!, beforeChild = f.engine.rectOf(child.path)!, beforeSibling = f.engine.rectOf(sibling.path)!
  await drag({ x: beforeChild.x + 20, y: beforeChild.y + 20 }, { x: before.x + before.w + 100, y: beforeChild.y + 20 })
  assert.equal(diskMoves, 0)
  assert.deepEqual(writes.sort(), [root.path, folder.path].sort())
  assert.ok(f.engine.rectOf(folder.path)!.w > before.w)
  assert.deepEqual(f.engine.rectOf(sibling.path), beforeSibling)
  const moved = f.engine.rectOf(child.path)!
  await f.engine.refreshLoaded(); await frame()
  assert.deepEqual(f.engine.rectOf(child.path), moved)
  await f.engine.layoutEditor.undo(); await frame()
  const restored = f.engine.rectOf(folder.path)!
  assert.ok(Math.abs(restored.w - before.w) < 1e-7, `undo restores container width ${restored.w} vs ${before.w}`)
  assert.ok(Math.abs(f.engine.rectOf(child.path)!.x - beforeChild.x) < 1e-7)
  // Resize from the visible handle; width/height change independently, content size stays fixed.
  const header = f.engine.rectOf(folder.path)!
  pointer('pointerdown', header.x + 20, header.y + 10); pointer('pointerup', header.x + 20, header.y + 10); await frame()
  const r = f.engine.rectOf(folder.path)!, childWidth = f.engine.rectOf(child.path)!.w
  await drag({ x: r.x + r.w, y: r.y + r.h }, { x: r.x + r.w + 100, y: r.y + r.h + 50 })
  assert.ok(Math.abs(f.engine.rectOf(folder.path)!.w - r.w - 100) < 1e-7)
  assert.ok(Math.abs(f.engine.rectOf(child.path)!.w - childWidth) < 1e-7)
  assert.deepEqual(writes, [root.path], 'resizing the outer frame belongs only to its parent')
})

test('layout save failure restores geometry, external layouts refresh, and canceled drags write nothing', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let saves = 0, notice = ''
  const f = fixture(() => {}, { onNotice: text => { notice = text } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const doc = { ...emptyLayout(), items: { [file.name]: { x: 80, y: 110, width: 300, height: 210, scale: .3 } } }
  f.source.readLayout = async () => ({ document: structuredClone(doc), revision: 'current' })
  f.source.saveLayouts = async () => { saves++; return { ok: false, error: '只读目录' } }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.setLayoutMode(true)
  const before = f.engine.rectOf(file.path)!
  pointer('pointerdown', before.x + 10, before.y + 10)
  pointer('pointermove', before.x + 100, before.y + 80)
  pointer('pointercancel', before.x + 100, before.y + 80)
  assert.equal(saves, 0); assert.deepEqual(f.engine.rectOf(file.path), before)
  pointer('pointerdown', before.x + 10, before.y + 10)
  pointer('pointermove', before.x + 100, before.y + 80)
  pointer('pointerup', before.x + 100, before.y + 80)
  await until(() => !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded()
  assert.equal(saves, 1); assert.match(notice, /只读/)
  assert.deepEqual(f.engine.rectOf(file.path), before)
  doc.items[file.name].x = 420; f.changed()
  await until(() => f.engine.rectOf(file.path)!.x > before.x)
  f.source.readLayout = async () => missingLayout()
  await f.engine.refreshLoaded()
  assert.ok(f.engine.rectOf(file.path), 'removing metadata falls back to automatic layout')
})

test('default drag places nodes freely above/left of the canvas and restores on reload and undo', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let diskMoves = 0
  const f = fixture(() => {}, { onMove: () => { diskMoves++ } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'nested', name: 'nested', path: '/project/nested', childCount: 2 }
  const child = { ...file, fileType: 'doc' as const, path: folder.path + '/photo.png' }
  const still = { ...child, id: 'still', name: 'still.png', path: folder.path + '/still.png' }
  const snapshots = new Map([
    [root.path, { revision: 'r1', document: { ...emptyLayout(), items: { nested: { x: 40, y: 100, width: 700, height: 490, scale: .7 } } } }],
    [folder.path, { revision: 'r2', document: { ...emptyLayout(), items: {
      [child.name]: { x: 60, y: 90, width: 300, height: 210, scale: .3 },
      [still.name]: { x: 500, y: 300, width: 300, height: 210, scale: .3 },
    } } }],
  ])
  f.source.list = async path => path === root.path ? [folder] : [child, still]
  f.source.readLayout = async path => structuredClone(snapshots.get(path)!)
  f.source.saveLayouts = async writes => {
    const saved = writes.map(w => ({ path: w.path, snapshot: { document: structuredClone(w.document), revision: Math.random().toString() } }))
    saved.forEach(s => snapshots.set(s.path, s.snapshot)); return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  await f.engine.reveal(folder.path); await frame(); await f.engine.refreshLoaded(); await frame()
  assert.equal(f.engine.layoutEditor.active, true, 'free placement is the initial interaction')
  const before = f.engine.rectOf(child.path)!, stable = f.engine.rectOf(still.path)!, parent = f.engine.rectOf(folder.path)!
  pointer('pointerdown', before.x + 20, before.y + 20)
  pointer('pointermove', before.x - 450, before.y - 350)
  pointer('pointerup', before.x - 450, before.y - 350)
  await until(() => !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  const moved = f.engine.rectOf(child.path)!
  assert.ok(Math.abs(moved.x - (before.x - 470)) < 1e-7, 'the card follows the full pointer delta')
  assert.ok(Math.abs(moved.y - (before.y - 370)) < 1e-7)
  assert.deepEqual(f.engine.rectOf(still.path), stable)
  assert.ok(f.engine.rectOf(folder.path)!.x < parent.x && f.engine.rectOf(folder.path)!.y < parent.y)
  assert.ok(snapshots.get(folder.path)!.document.items[child.name].x < 0)
  assert.ok(snapshots.get(root.path)!.document.items.nested.originX! < 0)
  assert.equal(diskMoves, 0)
  await f.engine.refreshLoaded(); await frame()
  assert.deepEqual(f.engine.rectOf(child.path), moved)
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(child.path), before)
  assert.deepEqual(f.engine.rectOf(folder.path), parent)
  await f.engine.setLayoutMode(false)
  assert.equal(f.engine.layoutEditor.active, false, 'disk moves require choosing their own mode')
})

test('edge panning keeps a dragged node under the pointer and Escape restores its view', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  f.source.readLayout = async () => ({ revision: 'v1', document: { ...emptyLayout(), items: { [file.name]: { x: 300, y: 200, width: 300, height: 210, scale: .3 } } } })
  f.source.saveLayouts = async () => { throw new Error('canceling must never save') }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); render(performance.now())
  const before = f.engine.rectOf(file.path)!, rootBefore = f.engine.rectOf(root.path)!
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  pointer('pointerdown', before.x + 20, before.y + 20)
  pointer('pointermove', 5, 200); render(performance.now())
  const atEdge = f.engine.rectOf(file.path)!, worldBeforePan = f.engine.layoutEditor.gesture!.node.pos.x
  await delay(280); render(performance.now())
  assert.ok(f.engine.layoutEditor.gesture!.node.pos.x < worldBeforePan)
  const afterPan = f.engine.rectOf(file.path)!
  assert.ok(Math.abs(afterPan.x - atEdge.x) < 1e-7)
  assert.ok(Math.abs(afterPan.y - atEdge.y) < 1e-7)
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  assert.deepEqual(f.engine.rectOf(file.path), before)
  assert.deepEqual(f.engine.rectOf(root.path), rootBefore)
})

test('overlapping cards keep siblings fixed, persist stacking, and hit the visible top card', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture(entry => { selected = entry })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const a = { ...file, fileType: 'doc' as const, id: 'a', name: 'a.pdf', path: root.path + '/a.pdf' }
  const b = { ...a, id: 'b', name: 'b.pdf', path: root.path + '/b.pdf' }
  let snapshot = { revision: 'v1', document: { ...emptyLayout(), items: {
    [a.name]: { x: 80, y: 120, width: 320, height: 224, scale: .32 },
    [b.name]: { x: 500, y: 120, width: 180, height: 126, scale: .18 },
  } } }
  f.source.list = async () => [a, b]
  f.source.readLayout = async () => structuredClone(snapshot)
  f.source.saveLayouts = async writes => {
    snapshot = { revision: 'v2', document: structuredClone(writes[0].document) }
    return { ok: true, snapshots: [{ path: root.path, snapshot }] }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame()
  const before = f.engine.rectOf(a.path)!, other = f.engine.rectOf(b.path)!, rootBefore = f.engine.rectOf(root.path)!
  pointer('pointerdown', before.x + 15, before.y + 15)
  pointer('pointermove', other.x + 15, other.y + 15)
  pointer('pointerup', other.x + 15, other.y + 15)
  await until(() => !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  assert.deepEqual(f.engine.rectOf(b.path), other)
  assert.deepEqual(f.engine.rectOf(root.path), rootBefore, 'in-bounds overlapping does not enlarge the parent')
  assert.ok(Math.abs(f.engine.rectOf(a.path)!.x - other.x) < 1e-7)
  assert.ok(snapshot.document.items[a.name].z! > (snapshot.document.items[b.name].z ?? 0))
  selected = null
  pointer('pointerdown', other.x + 30, other.y + 30); pointer('pointerup', other.x + 30, other.y + 30)
  assert.equal(selected?.path, a.path, 'the larger top card receives the click, not the smaller covered card')
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(a.path), before)
  assert.deepEqual(f.engine.rectOf(b.path), other)
})

test('folder side handles and numeric sizes change one frame without moving its siblings or contents', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'folder', name: 'folder', path: root.path + '/folder', childCount: 1 }
  const child = { ...file, fileType: 'doc' as const, path: folder.path + '/photo.png' }
  const other = { ...file, fileType: 'doc' as const, id: 'other', name: 'other.pdf', path: root.path + '/other.pdf' }
  const snapshots = new Map([
    [root.path, { revision: 'r1', document: { ...emptyLayout(), items: {
      folder: { x: 80, y: 100, width: 350, height: 245, scale: .35 },
      [other.name]: { x: 500, y: 120, width: 300, height: 210, scale: .3 },
    } } }],
    [folder.path, { revision: 'f1', document: { ...emptyLayout(), items: { [child.name]: { x: 70, y: 90, width: 200, height: 140, scale: .2 } } } }],
  ])
  f.source.list = async path => path === root.path ? [folder, other] : [child]
  f.source.readLayout = async path => structuredClone(snapshots.get(path) ?? missingLayout())
  f.source.saveLayouts = async writes => {
    const saved = writes.map(w => ({ path: w.path, snapshot: { revision: Math.random().toString(), document: structuredClone(w.document) } }))
    saved.forEach(s => snapshots.set(s.path, s.snapshot)); return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    pointer('pointerdown', x, y); pointer('pointermove', x + dx, y + dy); pointer('pointerup', x + dx, y + dy)
    await until(() => !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.refreshLoaded(); await frame()
  const initial = f.engine.rectOf(folder.path)!, sibling = f.engine.rectOf(other.path)!, contents = f.engine.rectOf(child.path)!
  pointer('pointerdown', initial.x + 20, initial.y + 10); pointer('pointerup', initial.x + 20, initial.y + 10); await frame()
  await drag(initial.x + initial.w, initial.y + initial.h / 2, 150, 40)
  const wide = f.engine.rectOf(folder.path)!
  assert.ok(Math.abs(wide.w - initial.w - 150) < 1e-7)
  assert.equal(wide.h, initial.h)
  await drag(wide.x + wide.w / 2, wide.y + wide.h, 45, 80)
  const tall = f.engine.rectOf(folder.path)!
  assert.equal(tall.w, wide.w); assert.ok(Math.abs(tall.h - wide.h - 80) < 1e-7)
  await f.engine.resizeFolder(folder.path, 600, 400); await frame()
  assert.equal(f.engine.folderSize(folder.path)!.width, 600)
  assert.equal(f.engine.folderSize(folder.path)!.height, 400)
  assert.deepEqual(f.engine.rectOf(other.path), sibling)
  assert.deepEqual(f.engine.rectOf(child.path), contents)
  await f.engine.resizeFolder(root.path, 1500, 1000); await frame()
  assert.equal(f.engine.folderSize(root.path)!.width, 1500)
  assert.equal(snapshots.get(root.path)!.document.canvas!.width, 1500)
  assert.deepEqual(f.engine.rectOf(child.path), contents)
})

test('folder header commands arrange only this directory, persist coordinates and undo without scaling', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const { folderHeader } = await import('../src/renderer/src/canvas/folderHeader.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let menu: Parameters<Callbacks['onContextMenu']>[0] | null = null
  const f = fixture(() => {}, { onContextMenu: ctx => { menu = ctx } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'folder', name: 'folder', path: root.path + '/folder', childCount: 3 }
  const peer = { ...file, fileType: 'doc' as const, id: 'peer', name: 'peer.pdf', path: root.path + '/peer.pdf' }
  const children = [1, 2, 3].map(id => ({ ...peer, id: String(id), name: `${id}.pdf`, path: folder.path + `/${id}.pdf` }))
  const snapshots = new Map([
    [root.path, { revision: 'r1', document: { ...emptyLayout(), items: {
      folder: { x: 30, y: 100, width: 600, height: 420, scale: .6 },
      [peer.name]: { x: 700, y: 120, width: 200, height: 140, scale: .2 },
    } } }],
    [folder.path, { revision: 'f1', document: { ...emptyLayout(), items: Object.fromEntries(children.map((c, i) => [c.name,
      { x: 100, y: 150, width: [420, 460, 300][i], height: [240, 250, 260][i], scale: [.42, .46, .3][i], z: i },
    ])) } }],
  ])
  const original = structuredClone(snapshots.get(folder.path)!.document)
  let writesCount = 0, fail = false
  f.source.list = async path => path === root.path ? [folder, peer] : children
  f.source.readLayout = async path => structuredClone(snapshots.get(path) ?? missingLayout())
  f.source.saveLayouts = async writes => {
    writesCount++
    if (fail) return { ok: false, error: 'read-only fixture' }
    const saved = writes.map(w => ({ path: w.path, snapshot: { revision: `v${writesCount}`, document: structuredClone(w.document) } }))
    saved.forEach(s => snapshots.set(s.path, s.snapshot)); return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  const click = (action: 'menu' | 'arrange') => {
    const h = folderHeader(f.engine.rectOf(folder.path)!, f.canvas.clientWidth)!
    const a = h.actions.find(a => a.action === action)!
    pointer('pointerdown', a.x + a.w / 2, a.y + a.h / 2)
    pointer('pointerup', a.x + a.w / 2, a.y + a.h / 2)
  }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.refreshLoaded(); await frame()
  const sibling = f.engine.rectOf(peer.path)!, oldFolder = f.engine.rectOf(folder.path)!
  const sizes = children.map(c => f.engine.rectOf(c.path)!)
  click('menu')
  assert.equal(menu?.target?.path, folder.path)
  assert.equal(menu?.dir.path, folder.path)
  assert.equal(writesCount, 0, 'menu click must not drag or save a layout')
  click('arrange')
  await until(() => writesCount === 1 && !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  const arranged = snapshots.get(folder.path)!.document
  assert.equal(arranged.items['1.pdf'].y, arranged.items['2.pdf'].y)
  assert.ok(arranged.items['3.pdf'].y > arranged.items['1.pdf'].y)
  assert.deepEqual(f.engine.rectOf(peer.path), sibling)
  assert.deepEqual(f.engine.rectOf(folder.path), oldFolder)
  children.forEach((c, i) => {
    const r = f.engine.rectOf(c.path)!
    assert.equal(r.w, sizes[i].w); assert.equal(r.h, sizes[i].h)
    assert.equal(arranged.items[c.name].scale, original.items[c.name].scale)
    assert.equal(arranged.items[c.name].z, original.items[c.name].z)
  })
  await f.engine.layoutEditor.undo(); await frame()
  children.forEach((c, i) => assert.deepEqual(f.engine.rectOf(c.path), sizes[i]))
  fail = true
  await f.engine.arrangeFolder(folder.path); await frame()
  children.forEach((c, i) => assert.deepEqual(f.engine.rectOf(c.path), sizes[i], 'failed arrange restores the previous placement'))
})

test('portrait image hit bounds exclude old side margins, keep captions clickable and allow dragging', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const oldRaf = globalThis.requestAnimationFrame, oldBitmap = globalThis.createImageBitmap
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null, writes = 0
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  globalThis.createImageBitmap = (async () => ({ width: 120, height: 300, close() {} })) as typeof createImageBitmap
  const f = fixture(e => { selected = e })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = oldRaf; globalThis.createImageBitmap = oldBitmap })
  let snapshot = { revision: 'v1', document: { ...emptyLayout(), items: {
    [file.name]: { x: 200, y: 200, width: 300, height: 210, scale: .3 },
  } } }
  f.source.readLayout = async () => structuredClone(snapshot)
  f.source.thumbnail = async () => new Blob(['portrait'])
  f.source.saveLayouts = async batch => {
    writes++
    const saved = batch.map(w => ({ path: w.path, snapshot: { revision: String(writes), document: structuredClone(w.document) } }))
    snapshot = saved[0].snapshot as typeof snapshot
    return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  const slot = f.engine.rectOf(file.path)!
  await frame(); await frame()
  const image = f.engine.rectOf(file.path)!
  assert.ok(Math.abs(image.w / image.h - .4) < 1e-8)
  assert.ok(image.w < slot.w / 2)
  const oldCamera = f.engine.rectOf(root.path)!
  pointer('pointerdown', slot.x + 3, slot.y + slot.h / 2)
  pointer('pointermove', slot.x + 33, slot.y + slot.h / 2)
  pointer('pointerup', slot.x + 33, slot.y + slot.h / 2)
  await frame()
  assert.equal(writes, 0, 'blank side margin pans rather than saving a file move')
  assert.equal(selected, null)
  assert.ok(Math.abs(f.engine.rectOf(root.path)!.x - oldCamera.x - 30) < 1e-7)
  const moved = f.engine.rectOf(file.path)!
  pointer('pointerdown', moved.x + moved.w / 2, moved.labelY! + 9)
  pointer('pointerup', moved.x + moved.w / 2, moved.labelY! + 9)
  assert.equal(selected?.path, file.path, 'filename outside the selection still selects the file')
  pointer('pointerdown', moved.x + moved.w / 2, moved.y + moved.h / 2)
  pointer('pointermove', moved.x + moved.w / 2 + 40, moved.y + moved.h / 2 + 15)
  pointer('pointerup', moved.x + moved.w / 2 + 40, moved.y + moved.h / 2 + 15)
  await until(() => writes === 1 && !f.engine.layoutEditor.interacting); await frame()
  const after = f.engine.rectOf(file.path)!
  assert.ok(Math.abs(after.x - moved.x - 40) < 1e-7)
  assert.ok(Math.abs(after.y - moved.y - 15) < 1e-7)
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(file.path), moved)
})

test('gallery arrangement normalizes file frames, preserves folders and supports exact undo and failed-save recovery', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const f = fixture()
  t.after(() => f.engine.dispose())
  const folder = { ...root, id: 'folder', name: 'folder', path: root.path + '/folder', childCount: 5 }
  const files = [1, 2, 3].map(i => ({ ...file, id: String(i), name: `${i}.tiff`, path: root.path + `/${i}.tiff` }))
  const initial = { ...emptyLayout(), items: {
    folder: { x: 30, y: 60, width: 180, height: 126, scale: .18, z: 1 },
    ...Object.fromEntries(files.map((f, i) => [f.name, { x: 50 + i * 250, y: 300, width: i ? 90 : 280, height: i ? 63 : 196, scale: i ? .09 : .28, z: i + 2 }]))
  } }
  let snapshot = { revision: 'v1', document: initial }, writes = 0, fail = false, childReads = 0
  f.source.list = async path => { if (path === root.path) return [folder, ...files]; childReads++; return [] }
  f.source.readLayout = async path => path === root.path ? structuredClone(snapshot) : missingLayout()
  f.source.saveLayouts = async batch => {
    writes++
    if (fail) return { ok: false, error: 'read-only test' }
    const saved = batch.map(w => ({ path: w.path, snapshot: { revision: String(writes), document: structuredClone(w.document) } }))
    snapshot = saved.find(s => s.path === root.path)!.snapshot as typeof snapshot
    return { ok: true, snapshots: saved }
  }
  f.engine.setRoot(root); await f.engine.refreshLoaded()
  const folderBefore = f.engine.rectOf(folder.path)!, before = files.map(c => f.engine.rectOf(c.path)!)
  await f.engine.galleryFolder(root.path)
  const arranged = snapshot.document
  assert.equal(writes, 1)
  assert.equal(childReads, 0, 'arranging files never reads subdirectory contents')
  const frames = files.map(c => arranged.items[c.name as keyof typeof arranged.items])
  assert.equal(frames[0].width, frames[1].width)
  assert.equal(frames[0].height, frames[2].height)
  assert.ok(frames[0].y > 60 + 126)
  assert.deepEqual(f.engine.rectOf(folder.path), folderBefore)
  await f.engine.layoutEditor.undo()
  files.forEach((c, i) => assert.deepEqual(f.engine.rectOf(c.path), before[i]))
  assert.deepEqual(f.engine.rectOf(folder.path), folderBefore)
  fail = true; await f.engine.galleryFolder(root.path)
  files.forEach((c, i) => assert.deepEqual(f.engine.rectOf(c.path), before[i]))
})

test('grouped real folders drag by their outer border and compact without moving contents or siblings', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const { geometry } = await import('../src/renderer/src/canvas/spatialLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const folder = { ...root, id: 'many', name: 'many', path: root.path + '/many', childCount: 205 }
  const peer = { ...file, id: 'peer', fileType: 'doc' as const, name: 'peer.pdf', path: root.path + '/peer.pdf' }
  const entries = Array.from({ length: 205 }, (_, i) => ({ ...peer, id: String(i), name: `${i}.pdf`, path: folder.path + `/${i}.pdf`, mtime: new Date(2026, 2, 1).getTime() }))
  let snapshot = { revision: 'r1', document: { ...emptyLayout(), items: {
    many: { x: 30, y: 100, width: 600, height: 500, scale: .4 },
    [peer.name]: { x: 700, y: 120, width: 200, height: 140, scale: .2 },
  } } }
  const writes: string[] = []
  f.source.list = async path => path === root.path ? [folder, peer] : entries
  f.source.readLayout = async path => path === root.path ? structuredClone(snapshot) : missingLayout()
  f.source.saveLayouts = async batch => {
    assert.equal(batch.length, 1); assert.equal(batch[0].path, root.path)
    writes.push(batch[0].path)
    snapshot = { revision: `v${writes.length}`, document: structuredClone(batch[0].document) }
    return { ok: true, snapshots: [{ path: root.path, snapshot }] }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.refreshLoaded(); await frame()
  const node = (f.engine as unknown as { root: import('../src/renderer/src/canvas/engine.ts').Node }).root.children!.find(n => n.entry?.path === folder.path)!
  assert.equal(node.bucketCount, 2)
  const groups = node.children!.map(geometry), original = f.engine.rectOf(folder.path)!, sibling = f.engine.rectOf(peer.path)!
  // Click just outside the left frame, where the user's screenshot marks the drag handle.
  const x = original.x - 3, y = original.y + 75
  pointer('pointerdown', x, y); pointer('pointermove', x + 55, y + 30); pointer('pointerup', x + 55, y + 30)
  await until(() => writes.length === 1 && !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  const moved = f.engine.rectOf(folder.path)!
  assert.ok(Math.abs(moved.x - original.x - 55) < 1e-7)
  assert.ok(Math.abs(moved.y - original.y - 30) < 1e-7)
  assert.deepEqual(f.engine.rectOf(peer.path), sibling)
  assert.deepEqual(node.children!.map(geometry), groups)
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(folder.path), original)
  await f.engine.compactFolder(folder.path); await frame()
  const compact = f.engine.rectOf(folder.path)!
  assert.ok(compact.w < original.w && compact.h < original.h)
  assert.equal(compact.x, original.x); assert.equal(compact.y, original.y)
  assert.equal(node.bucketCount, 2, 'compacting keeps automatic grouping and lazy content')
  assert.deepEqual(node.children!.map(geometry), groups)
  assert.deepEqual(f.engine.rectOf(peer.path), sibling)
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(folder.path), original)
})

test('month groups and their files drag, save and undo within the real owning directory while keeping lazy grouping', async t => {
  const { emptyLayout, missingLayout, parseDirectoryLayout } = await import('../src/core/directoryLayout.ts')
  const { geometry } = await import('../src/renderer/src/canvas/spatialLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, diskMoves = 0
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture(() => {}, { onMove: () => { diskMoves++ } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  type Node = import('../src/renderer/src/canvas/engine.ts').Node
  const internal = f.engine as unknown as { root: Node; screenRect(n: Node): { x: number; y: number; w: number; h: number } }
  const folder = { ...root, id: 'many', name: 'many', path: root.path + '/many', childCount: 205 }
  const entries = Array.from({ length: 205 }, (_, i) => ({ ...file, fileType: 'doc' as const, id: String(i), name: `${i}.pdf`, path: folder.path + `/${i}.pdf`, mtime: new Date(2026, 2, 1).getTime() }))
  const snapshots = new Map<string, import('../src/core/directoryLayout.ts').LayoutSnapshot>([
    [root.path, { revision: 'r1', document: { ...emptyLayout(), items: { many: { x: 30, y: 80, width: 800, height: 450, scale: .25 } } } }],
  ])
  let writes = 0, fail = false
  f.source.list = async path => path === root.path ? [folder] : entries
  f.source.readLayout = async path => structuredClone(snapshots.get(path) ?? missingLayout())
  f.source.saveLayouts = async batch => {
    writes++
    if (fail) return { ok: false, error: 'fixture denied' }
    const saved = batch.map(w => {
      assert.ok([root.path, folder.path].includes(w.path), 'never write to a synthetic month path')
      return { path: w.path, snapshot: { revision: `v${writes}`, document: structuredClone(parseDirectoryLayout(w.document)) } }
    })
    saved.forEach(s => snapshots.set(s.path, s.snapshot)); return { ok: true, snapshots: saved }
  }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    const count = writes
    pointer('pointerdown', x, y); pointer('pointermove', x + dx, y + dy); pointer('pointerup', x + dx, y + dy)
    await until(() => writes > count && !f.engine.layoutEditor.interacting); await f.engine.refreshLoaded(); await frame()
  }
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.refreshLoaded(); await frame()
  const parent = internal.root.children![0], group = parent.children![0], other = parent.children![1]
  assert.ok(group.virtual); assert.equal(group.children, null)
  const original = geometry(group), stable = geometry(other), r = internal.screenRect(group)
  await drag(r.x + r.w / 2, r.y + r.h / 2, 55, 30)
  const saved = snapshots.get(folder.path)!.document!
  assert.equal(saved.grouping?.mode, 'month')
  assert.equal(Object.keys(saved.items).length, 0, 'view groups are separate from physical filename entries')
  assert.ok(saved.grouping!.groups[group.name].x > original.x)
  assert.equal(group.children, null, 'dragging a group does not eagerly load its contents')
  assert.equal(parent.bucketCount, 2)
  assert.deepEqual(geometry(other), stable)
  const moved = geometry(group)
  await f.engine.refreshLoaded(); await frame(); assert.deepEqual(geometry(group), moved)
  await f.engine.setLayoutMode(false); await f.engine.setLayoutMode(true)
  assert.equal(parent.bucketCount, 2, 'switching drag modes never flattens the view')
  await f.engine.layoutEditor.undo(); await frame(); assert.deepEqual(geometry(group), original)
  // Opening a real file through a month group still resolves its original disk path.
  assert.equal(await f.engine.reveal(entries[0].path), null); await frame()
  const child = group.children!.find(n => n.entry?.path === entries[0].path)!
  const oldChild = geometry(child), cr = f.engine.rectOf(entries[0].path)!
  await drag(cr.x + cr.w / 2, cr.y + cr.h / 2, 40, 20)
  assert.notEqual(geometry(child).x, oldChild.x)
  assert.equal(snapshots.get(folder.path)!.document!.grouping!.groups[group.name].items![child.name].x, child.pos.x)
  await f.engine.layoutEditor.undo(); await frame(); assert.deepEqual(geometry(child), oldChild)
  // A failed view edit restores geometry and never changes physical files.
  const before = parent.children!.map(geometry)
  fail = true; await f.engine.arrangeFolder(folder.path); await frame()
  assert.deepEqual(parent.children!.map(geometry), before)
  assert.equal(diskMoves, 0)
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.refreshLoaded(); await frame()
  assert.equal(internal.root.children![0].bucketCount, 2, 'a fresh canvas restores the grouped representation')
})

test('host camera survives root loading and resize without becoming user input',async t=>{
  const original=globalThis.ResizeObserver
  let resize=()=>{}
  globalThis.ResizeObserver=class { constructor(cb:()=>void){resize=cb} observe(){} disconnect(){} } as unknown as typeof ResizeObserver
  let inputs=0
  const f=fixture(()=>{}, {onCameraInput:()=>{inputs++}})
  t.after(()=>{f.engine.dispose();globalThis.ResizeObserver=original})
  const reference={width:1200,height:760}, camera={x:342,y:284,zoom:2.1}
  f.engine.applyCamera(camera,reference)
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  assert.deepEqual(f.engine.cameraView(reference),camera,'async loading must not reset the recorded view')
  Object.assign(f.canvas,{clientWidth:720,clientHeight:480});resize()
  assert.deepEqual(f.engine.cameraView(reference),camera,'responsive resize keeps the normalized view')
  assert.equal(inputs,0,'loading and resize are not user gestures')
  f.engine.wheel({ctrlKey:true,metaKey:false,deltaX:0,deltaY:-12,deltaMode:0} as WheelEvent,360,240)
  assert.equal(inputs,1,'wheel publishes one user camera change')
  assert.ok(f.engine.cameraView(reference)!.zoom>camera.zoom)
})

test('host-controlled zoom animation can finish without camera echo cancellation',async t=>{
  const original=globalThis.requestAnimationFrame
  let render:FrameRequestCallback=()=>{}
  globalThis.requestAnimationFrame=cb=>{render=cb;return 1}
  let inputs=0
  const f=fixture(()=>{}, {onCameraInput:()=>{inputs++}})
  t.after(()=>{f.engine.dispose();globalThis.requestAnimationFrame=original})
  f.engine.setRoot(root);await f.engine.refreshLoaded()
  const frame={width:1200,height:760}, camera={x:500,y:350,zoom:1}
  f.engine.applyCamera(camera,frame)
  f.engine.zoomBy(1.2)
  await delay(3);render(performance.now())
  assert.ok(Math.abs(f.engine.cameraView(frame)!.zoom-1.2)<1e-8)
  assert.ok(inputs>=2,'navigation emits start and the final camera without stats polling')
})

test('website overview fits the real layout frame, not the recording initial extent',async t=>{
  const original=globalThis.requestAnimationFrame
  let render:FrameRequestCallback=()=>{}
  globalThis.requestAnimationFrame=cb=>{render=cb;return 1}
  const f=fixture(()=>{},{},{width:800,height:500})
  t.after(()=>{f.engine.dispose();globalThis.requestAnimationFrame=original})
  f.engine.viewInsets={horizontal:48,vertical:72}
  f.source.readLayout=async()=>({document:{format:'canvas-file-browser/layout',version:1,canvas:{x:-80,y:-40,width:2200,height:1400},items:{}},revision:'test'})
  f.engine.setRoot(root);await f.engine.refreshLoaded()
  f.engine.applyCamera({x:10000,y:10000,zoom:50},{width:1200,height:760})
  f.engine.overview();await delay(3);render(performance.now())
  const rect=f.engine.rectOf(root.path)!
  assert.ok(rect.x>=23 && rect.y>=35)
  assert.ok(rect.x+rect.w<=801 && rect.y+rect.h<=500)
})
