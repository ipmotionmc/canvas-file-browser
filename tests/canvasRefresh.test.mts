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

function fixture(onSelect: Callbacks['onSelect'] = () => {}, extra: Partial<Callbacks> = {}) {
  let entries: Entry[] = [file]
  let listener: ((event: DirectoryChange) => void) | null = null
  const source: FileSource = {
    root: async () => root, list: async () => entries,
    thumbnail: async () => null, contentUrl: entry => entry.path,
    watchDirectories: async () => {},
    onDirectoryChange: callback => { listener = callback; return () => { listener = null } },
  }
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 1400, clientHeight: 900,
    classList: { contains: () => false, toggle() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    getContext: () => new Proxy({ measureText: (text: string) => ({ width: text.length * 7 }) }, {
      get: (target, key) => key in target ? target[key as keyof typeof target] : () => {},
    }),
  }) as unknown as HTMLCanvasElement
  const engine = new CanvasEngine(canvas, source, { ...callbacks, ...extra, onSelect })
  return { engine, source, canvas, entries: (next: Entry[]) => { entries = next }, changed: () => listener?.({ root: root.path, paths: [root.path] }) }
}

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
