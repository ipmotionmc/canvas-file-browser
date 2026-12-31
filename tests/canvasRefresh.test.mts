import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { defaultBoard } from '../src/core/skins.ts'
import { paintSeed } from '../src/renderer/src/canvas/seedCard.ts'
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
  const classes = new Set<string>()
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: size.width, clientHeight: size.height,
    classList: {
      contains: (key: string) => classes.has(key),
      toggle(key: string, enabled: boolean) { if (enabled) classes.add(key); else classes.delete(key) },
    },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    getContext: () => new Proxy({ measureText: (text: string) => ({ width: text.length * 7 }), createLinearGradient: () => ({ addColorStop() {} }) }, {
      get: (target, key) => key in target ? target[key as keyof typeof target] : () => {},
    }),
  }) as unknown as HTMLCanvasElement
  const engine = new CanvasEngine(canvas, source, { ...callbacks, ...extra, onSelect })
  return { engine, source, canvas, entries: (next: Entry[]) => { entries = next }, changed: (names?: string[]) => listener?.({
    root: root.path, paths: [root.path], members: names && [{ path: root.path, names }],
  }) }
}

test('a cursor points at what an operation left, at the folder of what is not there yet, and knows a new file from an unread one', async () => {
  const item = (path: string, kind: 'dir' | 'file' = 'file'): Entry => ({ id: path, path, name: path.split('/').pop()!, kind, ...(kind === 'file' ? { fileType: 'text' as const } : { childCount: 3 }), size: 1, mtime: 1 })
  const tree: Record<string, Entry[]> = { '/project': [item('/project/A', 'dir'), item('/project/B', 'dir'), item('/project/r.md')], '/project/A': [1, 2, 3].map(n => item(`/project/A/${n}.md`)), '/project/B': [item('/project/B/9.md')] }
  let paint: (time: number) => void = () => {}
  const frames = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = callback => { paint = callback; return 1 }
  const { engine, source } = fixture()
  try {
    source.list = async path => tree[path] ?? []
    engine.workbench = true
    engine.setRoot(root)
    assert.equal(engine.lacks(['/project/A/1.md']), false, 'nothing has been read, so nothing is known to be missing')
    await engine.refreshLoaded()
    const folder = engine.cursorPlace(['/project/A/1.md'])!
    assert.deepEqual([folder.on, folder.there], ['/project/A', false])
    assert.equal(engine.lacks(['/project/A/1.md']), false, 'the folder has not been opened')
    assert.equal(engine.lacks(['/project/new.md']), true)
    assert.equal(engine.cursorPlace(['/project/new.md']), null, 'nowhere to point at in the project itself')
    for (let i = 0; i < 12; i++) { paint(performance.now()); await delay(20) }
    assert.equal(engine.cursorPlace(['/project/A/1.md'])!.there, true)
    assert.equal(engine.lacks(['/project/A/4.md']), true)
    // Renamed, then moved: the old path is announced as well, and must not draw in the folder it was in.
    tree['/project/A'] = [item('/project/A/1.md'), item('/project/A/2b.md'), item('/project/A/3.md')]
    await engine.refreshLoaded()
    assert.deepEqual(engine.cursorPlace(['/project/A/2.md', '/project/A/2b.md']), engine.cursorPlace(['/project/A/2b.md']))
    tree['/project/A'].pop(); tree['/project/B'].push(item('/project/B/3.md'))
    await engine.refreshLoaded()
    assert.equal(engine.cursorPlace(['/project/A/3.md', '/project/B/3.md'])!.on, '/project/B/3.md')
    // A folder full of files is one thing to point at.
    assert.equal(engine.cursorPlace(Array.from({ length: 60 }, (_, n) => `/project/A/${n}.md`))!.on, '/project/A')
  } finally { engine.dispose(); globalThis.requestAnimationFrame = frames }
})

test('seed art shows status without prompt or parameters and drops labels at overview zoom', () => {
  const labels: string[] = []
  const ctx = new Proxy({
    measureText: (text: string) => ({ width: text.length * 8 }),
    fillText: (text: string) => labels.push(text),
    createLinearGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => key in target ? target[key as keyof typeof target] : () => {} }) as unknown as CanvasRenderingContext2D
  const draw = (w: number, state: 'failed' | 'running') => {
    labels.length = 0
    paintSeed(ctx, { kind: 'video', state, phase: '下载结果', promptPreview: 'lake', spec: '8 秒', aspectRatio: '9:16' },
      '山谷.seed.json', { x: 0, y: 0, w, h: w * 16 / 9 }, null, text => text, false)
    return labels.join(' ')
  }
  assert.equal(draw(180, 'running'), '视频 · 下载中 山谷')
  assert.equal(draw(180, 'failed'), '视频 · 生成失败 山谷')
  assert.equal(draw(59, 'running'), '下载中')
  assert.equal(draw(59, 'failed'), '生成失败')
  assert.equal(draw(40, 'running'), '')
})

test('a click reports what it hit, and a double-click on blank canvas adds a node there', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const taps: (string | null)[] = [], added: { dir: string; x: number; y: number }[] = []
  const f = fixture(() => {}, {
    onTap: entry => { taps.push(entry?.path ?? null) },
    onAdd: (dir, point) => { added.push({ dir: dir.path, ...point }) },
  })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  render(performance.now())
  const click = (x: number, y: number) => {
    for (const type of ['pointerdown', 'pointerup'])
      f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  }
  const r = f.engine.rectOf(file.path)!
  click(r.x + r.w / 2, r.y + r.h / 2)
  assert.deepEqual(taps, [file.path])
  const x = r.x + r.w + 60, y = r.y + r.h + 60
  click(x, y); click(x, y)
  assert.deepEqual(taps, [file.path, null])
  assert.deepEqual(added, [{ dir: root.path, x, y }])
})

test('a canvas seed opens in place and selection follows the output through directory refresh', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, selected: Entry | null = null, opened = ''
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(entry => { selected = entry }, {
    onSeedOpen: entry => { opened = entry.path },
    onOpen: () => assert.fail('a seed should not open a tab'),
  })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  const seed: Entry = { ...file, name: 'photo.seed.json', id: 'seed', fileType: 'text', path: '/project/photo.seed.json',
    seed: { kind: 'image', aspectRatio: '9:16', state: 'draft', phase: '草稿', promptPreview: 'lake' } }
  f.entries([seed])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  render(performance.now())
  const r = f.engine.rectOf(seed.path)!
  assert.ok(Math.abs(r.w / r.h - 9 / 16) < 1e-8)
  const click = (x: number) => {
    for (const type of ['pointerdown', 'pointerup']) f.canvas.dispatchEvent(Object.assign(new Event(type), {
      button: 0, pointerId: 1, clientX: x, clientY: r.y + r.h / 2,
    }))
  }
  click(r.x - 10)
  assert.equal(selected, null)
  click(r.x + r.w / 2)
  assert.equal(opened, '')
  assert.deepEqual(f.engine.visibleSelection(seed.path), { x: r.x, y: r.y, w: r.w, h: r.h })
  click(r.x + r.w / 2)
  assert.equal(opened, seed.path)
  f.entries([{ ...seed, seed: { ...seed.seed!, state: 'succeeded', result: file.name } }, file])
  await f.engine.refreshLoaded()
  assert.equal(selected?.path, file.path)
  assert.equal(selected?.seedSlot?.path, seed.path)
  assert.equal(f.engine.rectOf(seed.path), null)
  assert.deepEqual(f.engine.rectOf(file.path), r)
})

test('a completed video occupies the same slot in a balanced sheet without decoding previews for layout', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  let reads = 0
  f.source.thumbnail = async () => { reads++; return null }
  f.engine.workbench = true
  const seeds: Entry[] = Array.from({ length: 5 }, (_, i) => ({
    ...file, id: 's' + i, name: i + '.seed.json', path: '/project/' + i + '.seed.json', fileType: 'text',
    seed: { kind: 'video', state: 'draft', phase: '草稿', aspectRatio: '16:9' },
  }))
  f.entries(seeds)
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const before = seeds.map(s => f.engine.rectOf(s.path)!)
  assert.equal(before[0].y, before[1].y)
  assert.ok(before[2].y > before[1].y)
  assert.equal(before[2].y, before[4].y)
  const clip: Entry = { ...file, id: 'clip', name: 'clip.mp4', path: '/project/clip.mp4', fileType: 'video' }
  f.entries([{ ...seeds[0], seed: { ...seeds[0].seed!, state: 'succeeded', result: clip.name } }, ...seeds.slice(1), clip])
  await f.engine.refreshLoaded()
  assert.deepEqual([clip, ...seeds.slice(1)].map(s => f.engine.rectOf(s.path)), before)
  assert.equal(reads, 0)
})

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
  await f.engine.reveal(a.path, { delivery: true }); await frame()
  assert.equal(f.engine.navigation.canReturnToOrigin, false)
  await f.engine.reveal(b.path, { delivery: true }); await frame()
  assert.equal(f.engine.navigation.canReturnToOrigin, true)
  f.engine.endDeliveryReview(); await frame()
  rect().forEach((value, i) => assert.ok(Math.abs(value - origin[i]) < 1e-7))
  assert.equal(f.engine.navigation.canReturnToOrigin, false)
  f.engine.forward(); await frame()
  f.engine.forward(); await frame()
  assert.equal(f.engine.navigation.canReturnToOrigin, true)
  await f.engine.reveal(a.path); await frame()
  assert.equal(f.engine.navigation.canReturnToOrigin, false)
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

test('workbench directory views share the destination even when a portrait folder fits by height', async t => {
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture(undefined, {}, { width: 850, height: 720 })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const dirs = ['a', 'b', 'c'].map(name => ({ ...root, id: name, name, path: root.path + '/' + name }))
  f.source.list = async path => path === root.path ? dirs : []
  f.engine.workbench = true
  f.engine.viewInsets = { horizontal: 34, vertical: 38 }
  f.engine.bottomInset = 54
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  render(performance.now())
  f.engine.suspended = true
  await f.engine.reveal(dirs[1].path)
  render(performance.now())
  assert.equal(f.engine.navigation.dir?.path, dirs[1].path)
  assert.equal(f.engine.navigation.moving, false)
  f.engine.suspended = false
  render(performance.now())
  assert.equal(f.engine.currentDir()?.path, dirs[1].path)
  f.engine.suspended = true
  f.engine.back()
  render(performance.now())
  assert.equal(f.engine.navigation.dir?.path, root.path)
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

test('dragging to reference a canvas file bypasses both layout writes and physical moves', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(() => {}, { onMove: () => assert.fail('must not move the file') }, { width: 560, height: 510 })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.source.saveLayouts = async () => assert.fail('must not save a layout')
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  render(performance.now())
  const rect = f.engine.rectOf(file.path)!
  const anchor = f.engine.seedBeside(file.path)!
  assert.ok(anchor)
  const proposed = anchor.preview('video', '9:16')
  assert.ok(Math.abs(proposed.width / proposed.height - 9 / 16) < 1e-8)
  let claimed = ''
  f.engine.beginReferenceDrag = entry => { claimed = entry.path; return true }
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
    f.canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, button: 0, clientX: rect.x + rect.w / 2,
      clientY: rect.y + rect.h / 2 + (type === 'pointerdown' ? 0 : 100),
    }))
    assert.equal(f.engine.layoutEditor.interacting, false)
  }
  assert.equal(claimed, file.path)
  assert.deepEqual(f.engine.rectOf(file.path), rect)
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
  await f.engine.layoutEditor.redo(); await frame()
  assert.deepEqual(f.engine.rectOf(child.path), moved)
  assert.deepEqual(f.engine.rectOf(sibling.path), beforeSibling)
  await f.engine.layoutEditor.undo(); await frame()
  assert.ok(Number.isFinite(f.engine.layoutEditor.nextRedoAt))
  // Resize from the visible handle; width/height change independently, content size stays fixed.
  const header = f.engine.rectOf(folder.path)!
  pointer('pointerdown', header.x + 20, header.y + 10); pointer('pointerup', header.x + 20, header.y + 10); await frame()
  const r = f.engine.rectOf(folder.path)!, childWidth = f.engine.rectOf(child.path)!.w
  await drag({ x: r.x + r.w, y: r.y + r.h }, { x: r.x + r.w + 100, y: r.y + r.h + 50 })
  assert.ok(Math.abs(f.engine.rectOf(folder.path)!.w - r.w - 100) < 1e-7)
  assert.ok(Math.abs(f.engine.rectOf(child.path)!.w - childWidth) < 1e-7)
  assert.equal(f.engine.layoutEditor.nextRedoAt, Infinity)
  assert.deepEqual(writes, [root.path], 'resizing the outer frame belongs only to its parent')
  const prior = f.engine.rectOf(folder.path)!, fixed = f.engine.rectOf(child.path)!
  writes = []
  await drag(prior, { x: prior.x - 24, y: prior.y - 16 })
  const enlarged = f.engine.rectOf(folder.path)!
  assert.ok(Math.abs(enlarged.x - prior.x + 24) < 1e-7)
  assert.ok(Math.abs(enlarged.y - prior.y + 16) < 1e-7)
  assert.ok(Math.abs(enlarged.w - prior.w - 24) < 1e-7)
  assert.ok(Math.abs(enlarged.h - prior.h - 16) < 1e-7)
  assert.deepEqual(f.engine.rectOf(child.path), fixed)
  assert.deepEqual(f.engine.rectOf(sibling.path), beforeSibling)
  assert.deepEqual(writes, [root.path])
  await f.engine.layoutEditor.undo(); await frame()
  assert.deepEqual(f.engine.rectOf(folder.path), prior)
  writes = []
  const x = prior.x + prior.w, y = prior.y + prior.h / 2
  pointer('pointerdown', x, y)
  pointer('pointermove', x + 32, y + 10); await frame()
  assert.equal(f.engine.layoutEditor.gesture?.resize, 'e')
  pointer('pointercancel', x + 32, y + 10); await frame()
  assert.deepEqual(f.engine.rectOf(folder.path), prior)
  assert.deepEqual(writes, [])
  pointer('pointerdown', x, y)
  pointer('pointerup', x + 32, y + 10)
  await until(() => !f.engine.layoutEditor.interacting); await frame()
  const final = f.engine.rectOf(folder.path)!
  assert.ok(Math.abs(final.w - prior.w - 32) < 1e-7)
  assert.equal(final.h, prior.h)
  assert.deepEqual(writes, [root.path])
  assert.equal(diskMoves, 0)
})

test('workbench reopening a tall resized folder keeps its two automatic file cards side by side', async t => {
  const { missingLayout } = await import('../src/core/directoryLayout.ts')
  const f = fixture()
  t.after(() => f.engine.dispose())
  const folder = { ...root, id: 'folder', name: 'folder', path: root.path + '/folder', childCount: 2 }
  const files = ['one', 'two'].map(name => ({ ...file, name, id: name, path: folder.path + '/' + name, fileType: 'doc' as const }))
  let saved = missingLayout()
  f.source.list = async path => path === root.path ? [folder] : files
  f.source.readLayout = async path => path === root.path ? structuredClone(saved) : missingLayout()
  f.source.saveLayouts = async changes => {
    assert.deepEqual(changes.map(c => c.path), [root.path])
    saved = { revision: 'resized', document: structuredClone(changes[0].document) }
    return { ok: true, snapshots: [{ path: root.path, snapshot: saved }] }
  }
  f.engine.workbench = true
  const open = async () => {
    f.engine.setRoot(root)
    await f.engine.reveal(files[0].path)
    const [a, b] = files.map(c => f.engine.rectOf(c.path)!)
    assert.equal(a.y, b.y)
    assert.ok(a.x + a.w < b.x)
    return f.engine.folderSize(folder.path)!
  }
  const before = await open()
  await f.engine.resizeFolder(folder.path, before.width, before.width * 2)
  const after = await open()
  assert.equal(after.height, before.width * 2)
  assert.equal(after.width, before.width)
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
  // A corner resizes the picture itself, keeps its shape and is remembered.
  f.engine.workbench = true; await frame()
  const before = f.engine.rectOf(file.path)!, saves = writes
  pointer('pointerdown', before.x, before.y)
  pointer('pointermove', before.x - before.w / 2, before.y - before.h / 2)
  pointer('pointerup', before.x - before.w / 2, before.y - before.h / 2)
  await until(() => writes === saves + 1 && !f.engine.layoutEditor.interacting); await frame()
  const larger = f.engine.rectOf(file.path)!
  assert.ok(Math.abs(larger.w - before.w * 1.5) < 1e-6 && Math.abs(larger.h - before.h * 1.5) < 1e-6)
  assert.ok(Math.abs(larger.x + larger.w - before.x - before.w) < 1e-6 && Math.abs(larger.y + larger.h - before.y - before.h) < 1e-6, 'the other corner stays')
  assert.ok(Math.abs(snapshot.document.items[file.name].scale - .45) < 1e-9, 'saved with the project')
  await f.engine.refreshLoaded(); await frame()
  assert.ok(Math.abs(f.engine.rectOf(file.path)!.w - larger.w) < 1e-6, 'the same after reading it again')
  await f.engine.layoutEditor.undo(); await frame()
  assert.ok(Math.abs(f.engine.rectOf(file.path)!.w - before.w) < 1e-6)
})

test('explicit gallery layout uses decoded aspect ratios and undo restores automatic placement', async t => {
  const { missingLayout } = await import('../src/core/directoryLayout.ts')
  const f = fixture()
  t.after(() => f.engine.dispose())
  f.engine.workbench = true
  const aspects = [16/9, 9/16, 4/3, 1, 9/16, 16/9, 16/9]
  const files = aspects.map((_, i) => ({ ...file, id: String(i), name: i + '.jpg', path: '/project/' + i + '.jpg' }))
  f.entries(files)
  let snapshot = missingLayout(), calls = 0
  f.source.readLayout = async () => structuredClone(snapshot)
  f.source.saveLayouts = async ([write]) => {
    snapshot = write.document ? { revision: 'sheet', document: structuredClone(write.document) } : missingLayout()
    return { ok: true, snapshots: [{ path: root.path, snapshot }] }
  }
  const { thumbs } = f.engine as unknown as { thumbs: { prepare: (files: Entry[]) => Promise<{width: number; height: number}[]> } }
  thumbs.prepare = async entries => {
    calls++
    return entries.map(e => ({ width: aspects[Number(e.id)] * 144, height: 144 }))
  }
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const positions = () => files.map(c => f.engine.rectOf(c.path))
  const before = positions()
  assert.equal(calls, 0)
  await f.engine.galleryFolder(root.path)
  assert.equal(calls, 1)
  const frames = files.map(c => snapshot.document!.items[c.name])
  frames.forEach((frame, i) => assert.ok(Math.abs(frame.width / frame.height - aspects[i]) < 1e-6))
  assert.equal(frames[0].y, frames[3].y)
  assert.ok(frames[4].y > frames[3].y)
  assert.ok(Math.abs(frames[0].x - frames[4].x) < 1e-6)
  await f.engine.layoutEditor.undo()
  assert.deepEqual(positions(), before)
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

test('dragging to chat references once and rolls back all provisional geometry', async t => {
  const { emptyLayout, missingLayout } = await import('../src/core/directoryLayout.ts')
  const originalRaf = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  let saves = 0, drops = 0
  const f = fixture(() => {}, { onAgentDrag: (item, event) => {
    if (!item || !event || event.clientX >= 0) return false
    if(event.type === 'pointerup') { drops++; assert.equal(item.path,file.path) }
    return true
  } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = originalRaf })
  const doc = { ...emptyLayout(), items: { [file.name]: { x: 80, y: 110, width: 300, height: 210, scale: .3 } } }
  f.source.readLayout = async () => ({ document: structuredClone(doc), revision: 'current' })
  f.source.saveLayouts = async () => { saves++; return { ok: false, error: '只读目录' } }
  const frame = async () => { await delay(3); render(performance.now()) }
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: x, clientY: y }))
  f.engine.setRoot(root); await f.engine.refreshLoaded(); await frame(); await f.engine.setLayoutMode(true)
  const before = f.engine.rectOf(file.path)!
  pointer('pointerdown', before.x + 10, before.y + 10)
  pointer('pointermove', before.x + 110, before.y + 90)
  pointer('pointermove', -30, before.y)
  pointer('pointerup', -30, before.y)
  await frame()
  assert.equal(drops, 1)
  assert.equal(saves, 0)
  assert.equal(f.engine.layoutEditor.interacting, false)
  assert.deepEqual(f.engine.rectOf(file.path), before)
})

test('small images wait for the camera to settle, distant siblings and folders stay lazy', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(() => {}, {}, { width: 240, height: 180 })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const folder = { ...root, id: 'f', name: 'f', path: root.path + '/f', childCount: 5 }
  const tiny = { ...file, name: 'b.png', path: '/project/b.png', id: 'b' }
  const doc = { ...emptyLayout(), items: {
    [file.name]: { x: 100, y: 80, width: 300, height: 210, scale: .3 },
    [tiny.name]: { x: 500, y: 80, width: 120, height: 84, scale: .12 },
    [folder.name]: { x: 100, y: 400, width: 500, height: 350, scale: .5 },
  } }
  const requests: string[] = []
  let deeper = 0
  f.source.readLayout = async () => ({ document: structuredClone(doc), revision: 'a' })
  f.source.list = async path => {
    if (path === root.path) return [file, tiny, folder]
    deeper++
    return []
  }
  f.source.thumbnail = async entry => { requests.push(entry.id); return null }
  f.engine.workbench = true
  f.engine.cfg.thumb = 40
  f.engine.cfg.expand = 146
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 400, zoom: .15 }, { width: 240, height: 180 })
  f.engine.wheel({ ctrlKey: true, deltaX: 0, deltaY: -1, deltaMode: 0 } as WheelEvent, 120, 90)
  render(performance.now())
  assert.deepEqual(requests, [])
  await delay(165)
  render(performance.now())
  assert.deepEqual(requests, [file.id])
  assert.equal(deeper, 0)
})

test('a compact group previews only its direct children after zoom settles', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const group = { ...root, id: 'f', name: 'f', path: '/project/f', childCount: 2 }
  const nested = { ...group, id: 'nested', name: 'nested', path: '/project/f/nested' }
  const image = { ...file, path: '/project/f/photo.png' }
  const reads: string[] = [], requests: string[] = []
  f.source.readLayout = async path => {
    const document = emptyLayout()
    if (path === root.path) document.items.f = { x: 100, y: 100, width: 300, height: 210, scale: .3 }
    return { document, revision: 'v1' }
  }
  f.source.list = async path => {
    if (path === root.path) return [group]
    reads.push(path)
    return path === group.path ? [nested, image] : []
  }
  f.source.thumbnail = async entry => { requests.push(entry.id); return null }
  f.engine.workbench = true
  f.engine.cfg.expand = 146
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: .32 }, { width: 1400, height: 900 })
  f.engine.wheel({ ctrlKey: true, deltaX: 0, deltaY: -1, deltaMode: 0 } as WheelEvent, 700, 450)
  render(performance.now())
  assert.deepEqual(reads, [])
  await delay(165)
  render(performance.now())
  await until(() => reads.length > 0)
  render(performance.now())
  await until(() => requests.length > 0)
  assert.deepEqual(reads, [group.path])
  assert.deepEqual(requests, [image.id])
})

test('compact folder artwork receives the click, shaky tap, multi-select and double-click without opening a folder', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  let selected: Entry | null = null, opened = '', multiple: Entry[] = []
  const f = fixture(e => { selected = e }, {
    onOpen: (files, index) => { opened = files[index].path },
    onMultiSelect: entries => { multiple = entries },
  })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const folder = { ...root, id: 'art', name: 'art', path: '/project/art', childCount: 2 }
  const files = ['a.csv', 'b.csv'].map(name => ({ ...file, name, id: name, fileType: 'text' as const, path: folder.path + '/' + name }))
  f.source.list = async path => path === root.path ? [folder] : files
  f.source.readLayout = async path => {
    const document = emptyLayout()
    if (path === root.path) document.items.art = { x: 300, y: 200, width: 180, height: 126, scale: .18 }
    else {
      document.items['a.csv'] = { x: 120, y: 180, width: 48, height: 180 }
      document.items['b.csv'] = { x: 300, y: 180, width: 400, height: 300 }
    }
    return { document, revision: 'initial' }
  }
  f.source.saveLayouts = async () => assert.fail('selecting files must not save a layout')
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: 1 }, { width: 1400, height: 900 })
  const frame = () => render(performance.now())
  frame()
  await until(() => !!f.engine.rectOf(files[0].path))
  frame()
  assert.equal(f.engine.rectOf(folder.path)?.expanded, false)
  const [a, b] = files.map(entry => f.engine.rectOf(entry.path)!)
  assert.ok(a.w < 12 && a.h < 40 && a.h > 12)
  const pointer = (type: string, r: typeof a, dx = 0, shiftKey = false) => f.canvas.dispatchEvent(Object.assign(new Event(type), {
    button: 0, pointerId: 1, clientX: r.x + r.w / 2 + dx, clientY: r.y + r.h / 2, shiftKey,
  }))
  const nearEdge = -a.w / 2 - 3
  pointer('pointermove', a, nearEdge)
  assert.equal(f.canvas.classList.contains('folder-grab'), false)
  pointer('pointerdown', a, nearEdge)
  for (const dx of [2, -2, 2, -2, 0]) pointer('pointermove', a, nearEdge + dx)
  assert.equal(f.canvas.classList.contains('layout-moving'), false)
  assert.equal(f.canvas.classList.contains('dragging'), false)
  pointer('pointerup', a, nearEdge); frame()
  assert.equal(selected?.path, files[0].path)
  assert.deepEqual(f.engine.visibleSelection(files[0].path), { x: a.x, y: a.y, w: a.w, h: a.h })
  pointer('pointerdown', b, 0, true); pointer('pointerup', b, 0, true); frame()
  assert.deepEqual(multiple.map(e => e.name), ['a.csv', 'b.csv'])
  f.engine.handTool = true
  pointer('pointermove', b)
  assert.equal(f.canvas.classList.contains('space'), true)
  pointer('pointerdown', b); pointer('pointerup', b)
  assert.equal(multiple.length, 2)
  f.engine.handTool = false
  for (let i = 0; i < 2; i++) { pointer('pointerdown', b); pointer('pointerup', b); frame() }
  assert.equal(opened, files[1].path)
  assert.equal(f.engine.navigation.moving, false)
})

test('workbench title scales with its group, stays above across the menu threshold and crowded layouts', async () => {
  const { Node } = await import('../src/renderer/src/canvas/engine.ts')
  const { groupTitle } = await import('../src/renderer/src/canvas/groupTitle.ts')
  const parent = new Node('root', 'dir', null, root)
  const group = new Node('01 视频样本', 'dir', parent, null)
  parent.children = [group]
  group.width = 140
  group.pos.y = 100
  const title = (z: number) => groupTitle(group, { x: 0, y: 100*z, w: 140*z, h: 100*z }, 1200, 1)
  const a = title(1)!, b = title(1.3)!
  assert.ok(a.outside && b.outside)
  assert.equal(b.scale, 1.3)
  assert.ok(Math.abs(b.y - a.y * 1.3) < .001)
  assert.equal(a.actions.length, 0)
  assert.equal(b.actions[0].h, 24)
  assert.ok(b.actions[0].y + 24 <= 130)
  assert.equal(title(.5), null)
  assert.equal(title(5)?.scale, 1.5)
  const peer = new Node(file.name, 'file', parent, file)
  peer.height = 88
  parent.children.push(peer)
  for (const z of [.9, 1, 1.52, 2]) {
    const h = title(z)!
    assert.ok(h.outside && h.y + h.h <= 100*z + .001)
  }
  parent.children.push(...Array.from({ length: 110 }, () => peer))
  assert.ok(title(1)?.outside)
  assert.equal(group.pos.y, 100)
})

test('one click opens audio or video from the play target while a draft stays a seed', async t => {
  const { playButton, canPlay } = await import('../src/renderer/src/canvas/playback.ts')
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const opened: string[] = []
  const f = fixture(() => {}, { onOpen: (files, index) => opened.push(files[index].name) })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const audio: Entry = { ...file, id:'sound', name:'sound.wav', path:'/project/sound.wav', fileType:'audio' }
  const video: Entry = { ...file, id:'film', name:'film.mp4', path:'/project/film.mp4', fileType:'video' }
  assert.equal(canPlay({...audio, seed: {kind:'audio', phase:'草稿', state:'draft'}}), false)
  assert.equal(canPlay({...video, name:'video.avi'}), false)
  f.engine.workbench = true
  f.entries([audio, video])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  render(performance.now())
  for (const entry of [audio, video]) {
    const box = f.engine.rectOf(entry.path)!
    const button = playButton(box, entry === audio)!
    for (const type of ['pointerdown', 'pointerup']) f.canvas.dispatchEvent(Object.assign(new Event(type), {
      button: 0, pointerId: 1, clientX: button.x, clientY: button.y,
    }))
  }
  assert.deepEqual(opened, [audio.name, video.name])
})

test('a workspace bookmark restores its folder and relative zoom without loading sibling directories', async t => {
  const f = fixture(), loaded: string[] = []
  t.after(() => f.engine.dispose())
  const nested = {...root, name:'shots', path:'/project/shots', id:'shots', childCount:1}
  const sibling = {...root, name:'assets', path:'/project/assets', id:'assets', childCount:1}
  f.source.list = async path => {
    loaded.push(path)
    return path === root.path ? [nested, sibling] : [{...file,path:path+'/photo.png'}]
  }
  f.engine.workbench = true
  f.engine.bottomInset = 54
  f.engine.setRoot(root)
  const view = {path:nested.path,id:nested.id,x:.42,y:.38,zoom:2.31}
  await f.engine.restoreBookmark(view)
  assert.deepEqual(loaded,[root.path,nested.path])
  assert.equal(f.engine.currentDir()?.path,nested.path)
  const saved = f.engine.bookmark()!
  for (const k of ['x','y','zoom'] as const) assert.ok(Math.abs(saved[k]-view[k]) < 1e-6)
  f.engine.setRoot(root)
  await f.engine.restoreBookmark({...view,id:'gone'})
  assert.equal(f.engine.currentDir()?.path,root.path)
})

test('user navigation wins against a delayed camera restore', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  const nested = {...root, name:'slow', path:'/project/slow', id:'slow', childCount:1}
  const pending = Promise.withResolvers<Entry[]>()
  f.source.list = async path => path === root.path ? [nested] : pending.promise
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const restore = f.engine.restoreBookmark({path:nested.path,id:nested.id,x:.5,y:.5,zoom:4})
  await delay(5)
  f.engine.wheel({ctrlKey:true,metaKey:false,deltaX:0,deltaY:-12,deltaMode:0} as WheelEvent,360,240)
  const view = f.engine.cameraView()
  pending.resolve([])
  await restore
  assert.deepEqual(f.engine.cameraView(),view)
})

test('small albums fill on first visit, keep their geometry across zoom and refresh a replaced image', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.requestAnimationFrame, create = document.createElement
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture()
  t.after(() => {
    f.engine.dispose()
    globalThis.requestAnimationFrame = original
    document.createElement = create
  })
  let surfaces = 0, photoX = 350
  document.createElement = ((tag: string) => {
    if (tag !== 'canvas') return create(tag)
    surfaces++
    return { getContext: () => f.canvas.getContext('2d') }
  }) as typeof document.createElement
  const group = { ...root, id: 'album', name: 'album', path: '/project/album', childCount: 1 }
  let photo = { ...file, path: group.path + '/' + file.name }
  const requested: number[] = []
  f.source.readLayout = async path => {
    const document = emptyLayout()
    if (path === root.path) document.items.album = { x: 100, y: 120, width: 200, height: 140, scale: .2 }
    else document.items[file.name] = { x: photoX, y: 200, width: 300, height: 210, scale: .3 }
    return { document, revision: '1' }
  }
  f.source.list = async path => path === root.path ? [{ ...group }] : [{ ...photo }]
  f.source.thumbnail = async entry => { requested.push(entry.mtime); return null }
  f.engine.workbench = true
  assert.equal(f.engine.overviewStacks, false)
  f.engine.cfg.expand = 146
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const draw = (zoom: number) => {
    f.engine.applyCamera({ x: 500, y: 350, zoom }, { width: 1400, height: 900 })
    render(performance.now())
  }
  draw(.24)
  await until(() => !!f.engine.rectOf(photo.path))
  for (const zoom of [.24, .6, .8, .6, .24]) {
    draw(zoom)
    const album = f.engine.rectOf(group.path)!, image = f.engine.rectOf(photo.path)!
    assert.ok(Math.abs((image.x - album.x) / album.w - .35) < 1e-6)
    assert.ok(Math.abs((image.y - album.y) / album.h - 2 / 7) < 1e-6)
    assert.ok(Math.abs(image.w / album.w - .3) < 1e-6)
    if (zoom === .24) {
      assert.equal(album.expanded, false)
      assert.deepEqual(requested, [1])
    }
    if (zoom === .8) assert.equal(album.expanded, true)
  }
  const before = surfaces
  assert.ok(before > 0)
  f.engine.layoutEditor.publish()
  await f.engine.refreshLoaded()
  draw(.24)
  assert.equal(surfaces, before, 'a UI update and unchanged directory read must keep warm tiles')
  photoX = 150
  await f.engine.refreshLoaded()
  draw(.24)
  assert.equal(surfaces, before + 1, 'a layout-only change must invalidate the affected group')
  const album = f.engine.rectOf(group.path)!, image = f.engine.rectOf(photo.path)!
  assert.ok(Math.abs((image.x - album.x) / album.w - .15) < 1e-6)
  photo = { ...photo, mtime: 2 }
  await f.engine.refreshLoaded()
  draw(.24)
  assert.deepEqual(requested, [1, 2])
})

test('panning over a large file preserves scale and pinch limits never reverse direction', async t => {
  const size = { width: 1000, height: 700 }
  const f = fixture(() => {}, {}, size)
  t.after(() => f.engine.dispose())
  f.engine.workbench = true
  f.engine.wheelMode = 'trackpad'
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: 7 }, size)
  f.engine.wheel({ deltaMode: 0, deltaX: 35, deltaY: -14 } as WheelEvent, 500, 350)
  assert.deepEqual(f.engine.cameraView(size), { x: 505, y: 348, zoom: 7 })
  const pinch = (deltaY: number) => f.engine.wheel({ deltaMode: 0, deltaX: 0, deltaY, ctrlKey: true } as WheelEvent, 180, 200)
  pinch(-1)
  assert.ok(f.engine.cameraView(size)!.zoom >= 7)
  pinch(1)
  assert.ok(f.engine.cameraView(size)!.zoom >= 7 * Math.exp(-.01) - 1e-8)
  f.engine.applyCamera({ x: 500, y: 350, zoom: .51 }, size)
  pinch(20)
  const limited = f.engine.cameraView(size)!
  assert.equal(limited.zoom, .5)
  assert.ok(Math.abs(limited.x - 320 / limited.zoom - (500 - 320 / .51)) < 1e-8)
})

test('an overlay pinch uses the canvas origin even with a wide agent pane and title bar', async t => {
  const size = { width: 1000, height: 700 }
  const f = fixture(() => {}, {}, size)
  t.after(() => f.engine.dispose())
  Object.assign(f.canvas, { getBoundingClientRect: () => ({ left: 650, top: 100 }) })
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: 1 }, size)
  f.engine.wheelFromClient({ clientX: 850, clientY: 250, ctrlKey: true, deltaX: 0, deltaY: -10, deltaMode: 0 } as WheelEvent)
  const c = f.engine.cameraView(size)!
  assert.ok(c.zoom > 1)
  assert.ok(Math.abs(c.x - 300 / c.zoom - 200) < 1e-8)
  assert.ok(Math.abs(c.y - 200 / c.zoom - 150) < 1e-8)
})

test('two-finger translation and scale share the midpoint, lifting a finger never clicks', async t => {
  const size = { width: 1000, height: 700 }
  let selections = 0
  const f = fixture(() => { selections++ }, {}, size)
  t.after(() => f.engine.dispose())
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: 1 }, size)
  selections = 0
  const touch = (type: string, pointerId: number, clientX: number) =>
    f.canvas.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType: 'touch', clientX, clientY: 220, button: 0 }))
  touch('pointerdown', 1, 200)
  touch('pointerdown', 2, 400)
  touch('pointermove', 2, 460)
  const view = f.engine.cameraView(size)!
  assert.ok(Math.abs(view.zoom - 1.3) < 1e-8)
  assert.ok(Math.abs(view.x + (330 - 500) / view.zoom - 300) < 1e-8)
  assert.ok(Math.abs(view.y + (220 - 350) / view.zoom - 220) < 1e-8)
  touch('pointerup', 2, 460)
  touch('pointermove', 1, 213)
  touch('pointerup', 1, 213)
  assert.ok(Math.abs(f.engine.cameraView(size)!.x - view.x + 10) < 1e-8)
  assert.equal(selections, 0)
})

test('reduced motion applies the whole wheel step immediately and zoom feedback tracks the first frame', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(() => {}, {}, { width: 1000, height: 700 })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  f.engine.wheelMode = 'mouse'
  f.entries([])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const initial = f.engine.cameraView()!.zoom
  const readings: number[] = []
  const unsubscribe = f.engine.subscribeZoom(() => readings.push(f.engine.getZoomPercent()))
  f.engine.wheel({ deltaX: 0, deltaY: -100, deltaMode: 0 } as WheelEvent, 500, 350)
  const result = f.engine.cameraView()!
  assert.ok(Math.abs(result.zoom / initial - Math.exp(.18)) < 1e-9)
  render(performance.now())
  assert.deepEqual(readings, [120])
  f.engine.wheelMode = 'trackpad'
  f.engine.wheel({ deltaX: 6, deltaY: 3, deltaMode: 0 } as WheelEvent, 500, 350)
  render(performance.now())
  assert.deepEqual(readings, [120], 'pan should not trigger UI rendering of the zoom value')
  unsubscribe()
  f.engine.wheel({ deltaX: 0, deltaY: 10, ctrlKey: true, deltaMode: 0 } as WheelEvent, 500, 350)
  render(performance.now())
  assert.deepEqual(readings, [120])
})

test('new input and externally controlled views cancel wheel easing before the next frame', async t => {
  const original = globalThis.requestAnimationFrame, media = globalThis.matchMedia
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  globalThis.matchMedia = (() => ({ matches: false })) as typeof matchMedia
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original; globalThis.matchMedia = media })
  f.engine.workbench = true
  f.engine.wheelMode = 'mouse'
  f.entries([])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const initial = f.engine.cameraView()!.zoom
  const wheel = () => f.engine.wheel({ deltaX: 0, deltaY: -100, deltaMode: 0 } as WheelEvent, 500, 350)
  wheel()
  const first = f.engine.cameraView()!
  assert.ok(first.zoom > initial && first.zoom < initial * Math.exp(.18))
  const pointer = { clientX: 450, clientY: 350, button: 0, pointerId: 42 }
  f.canvas.dispatchEvent(Object.assign(new Event('pointerdown'), pointer))
  f.canvas.dispatchEvent(Object.assign(new Event('pointerup'), pointer))
  await delay(12)
  render(performance.now())
  assert.deepEqual(f.engine.cameraView(), first)
  wheel()
  const view = { x: 600, y: 250, zoom: 1.5 }
  f.engine.applyCamera(view)
  await delay(12)
  render(performance.now())
  assert.deepEqual(f.engine.cameraView(), view)
})

test('offscreen content offers a direction only for a nonempty canvas and overview restores the project', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, direction: number | undefined
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(() => {}, { onStats: stats => { direction = stats.contentDirection } }, { width: 480, height: 450 })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  function sample() { for (let i = 0; i < 10; i++) render(performance.now()) }
  sample()
  assert.equal(direction, undefined)
  f.engine.applyCamera({ x: -3000, y: 350, zoom: 1 })
  sample()
  assert.equal(direction, 0, 'the file lies to the right')
  f.engine.overview()
  await delay(5)
  sample()
  assert.equal(direction, undefined)
  const visible = f.engine.rectOf(file.path)!
  assert.ok(visible.x > 0 && visible.x + visible.w < 480)
  f.entries([])
  await f.engine.refreshLoaded()
  await delay(240)
  f.engine.applyCamera({ x: -3000, y: 350, zoom: 1 })
  sample()
  assert.equal(direction, undefined)
})

test('canvas reveals cold photos and video posters once, with stable hit bounds and immediate reduced motion', async t => {
  const original = globalThis.createImageBitmap, originalMatch = globalThis.matchMedia
  const bitmap = { width: 90, height: 160, close() {} }
  const motion = { matches: false }
  globalThis.matchMedia = (() => motion) as typeof matchMedia
  globalThis.createImageBitmap = (async () => bitmap) as typeof createImageBitmap
  t.after(() => { globalThis.matchMedia = originalMatch; globalThis.createImageBitmap = original })
  for (const type of ['image', 'video', 'reduced'] as const) {
    motion.matches = type === 'reduced'
    const f = fixture()
    t.after(() => f.engine.dispose())
    f.engine.workbench = true
    const entry: Entry = type === 'video' ? { ...file, fileType: 'video', name: 'poster.mp4' } : file
    f.entries([entry])
    let reads = 0
    f.source.thumbnail = async () => { reads++; return new Blob(['photo']) }
    f.engine.setRoot(root); await f.engine.refreshLoaded()
    type Node = import('../src/renderer/src/canvas/engine.ts').Node
    const engine = f.engine as unknown as {
      root: Node; ctx: CanvasRenderingContext2D; frameNo: number; lastT: number
      drawFile(node: Node, x: number, y: number, w: number, h: number, alpha: number): void
    }
    const node = engine.root.children![0]
    let opacity = -1
    engine.ctx.drawImage = source => { if (source === bitmap) opacity = engine.ctx.globalAlpha }
    const frame = (time: number) => {
      opacity = -1
      engine.frameNo++
      engine.lastT = time
      engine.drawFile(node, 40, 40, 240, 180, .8)
      return opacity
    }
    assert.equal(frame(0), -1)
    await delay(1)
    assert.equal(frame(10), motion.matches ? .8 : 0)
    const initial = f.engine.rectOf(entry.path)
    assert.equal(frame(95), motion.matches ? .8 : .4)
    assert.equal(frame(200), .8)
    assert.equal(frame(210), .8)
    assert.equal(node.mediaReveal, undefined)
    assert.deepEqual(f.engine.rectOf(entry.path), initial)
    assert.equal(reads, 1)
  }
})

test('a tiny generated result retains the seed until its preview arrives without a second placeholder', async t => {
  const original = globalThis.createImageBitmap, originalMatch = globalThis.matchMedia
  globalThis.matchMedia = (() => ({ matches: false })) as typeof matchMedia
  const bitmap = { width: 90, height: 160, close() {} }
  globalThis.createImageBitmap = (async () => bitmap) as typeof createImageBitmap
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.matchMedia = originalMatch; globalThis.createImageBitmap = original })
  f.engine.workbench = true
  const seed: Entry = { ...file, name: 'photo.seed.json', id: 'seed', fileType: 'text', path: '/project/photo.seed.json',
    seed: { kind: 'image', aspectRatio: '9:16', state: 'running', phase: '生成中', promptPreview: 'lake' } }
  f.source.thumbnail = async () => new Blob(['preview'])
  f.entries([seed]); f.engine.setRoot(root); await f.engine.refreshLoaded()
  f.entries([{ ...seed, seed: { ...seed.seed!, state: 'succeeded', result: file.name } }, file])
  await f.engine.refreshLoaded()
  type Node = import('../src/renderer/src/canvas/engine.ts').Node
  const engine = f.engine as unknown as {
    root: Node; ctx: CanvasRenderingContext2D; lastT: number; cameraChangedAt: number
    drawFile(node: Node, x: number, y: number, w: number, h: number, alpha: number): void
  }
  const node = engine.root.children![0]
  const start = Math.round(performance.now())
  engine.cameraChangedAt = start - 200
  let backdrops = 0
  const alphas: number[] = []
  engine.ctx.drawImage = source => { if (source === bitmap) alphas.push(engine.ctx.globalAlpha) }
  engine.ctx.createLinearGradient = () => { backdrops++; return { addColorStop() {} } }
  const frame = (elapsed: number) => {
    engine.lastT = start + elapsed
    engine.drawFile(node, 0, 0, 48, 54, 1)
    assert.equal(node.mediaReveal, undefined)
  }
  assert.ok(node.seedReveal)
  frame(0)
  assert.ok(backdrops > 0)
  assert.deepEqual(alphas, [])
  await delay(1)
  frame(10); frame(140); frame(280)
  assert.deepEqual(alphas, [0, .5, 1])
  assert.equal(node.seedReveal, undefined)
})

test('a generated video is playable while waiting and its hit box follows the changing artwork', async t => {
  const original = globalThis.createImageBitmap, originalMatch = globalThis.matchMedia
  globalThis.matchMedia = (() => ({ matches: false })) as typeof matchMedia
  const bitmap = { width: 160, height: 90, close() {} }
  globalThis.createImageBitmap = (async () => bitmap) as typeof createImageBitmap
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.matchMedia = originalMatch; globalThis.createImageBitmap = original })
  f.engine.workbench = true
  const seed: Entry = { ...file, name: 'clip.seed.json', id: 'seed', fileType: 'text', path: '/project/clip.seed.json',
    seed: { kind: 'video', aspectRatio: '9:16', state: 'running', phase: '生成中' } }
  const clip: Entry = { ...file, fileType: 'video', path: '/project/clip.mp4', name: 'clip.mp4' }
  f.source.thumbnail = async () => new Blob(['poster'])
  f.entries([seed]); f.engine.setRoot(root); await f.engine.refreshLoaded()
  f.entries([{ ...seed, seed: { ...seed.seed!, state: 'succeeded', result: clip.name } }, clip])
  await f.engine.refreshLoaded()
  type Node = import('../src/renderer/src/canvas/engine.ts').Node
  type Rect = import('../src/renderer/src/canvas/mediaGeometry.ts').MediaRect
  const engine = f.engine as unknown as {
    root: Node; ctx: CanvasRenderingContext2D; lastT: number; frameNo: number
    drawnFiles: { sx: number; sy: number; sw: number; sh: number; play?: unknown }[]
    drawFile(node: Node, x: number, y: number, w: number, h: number, alpha: number): void
    visibleRect(node: Node, box: Rect): Rect
  }
  const node = engine.root.children![0]
  const start = Math.round(performance.now()), labels: string[] = []
  engine.ctx.fillText = text => { labels.push(text) }
  const frame = (elapsed: number) => {
    engine.lastT = start + elapsed
    engine.frameNo++
    labels.length = 0
    engine.drawFile(node, 10, 20, 320, 320, 1)
    const hit = engine.drawnFiles.at(-1)!
    assert.ok(hit.play)
    const rect = engine.visibleRect(node, { x: 10, y: 20, w: 320, h: 320 })
    assert.deepEqual(rect, { x: hit.sx, y: hit.sy, w: hit.sw, h: hit.sh })
    return rect
  }
  const before = frame(0)
  assert.deepEqual(labels, ['已完成 · 预览加载中'])
  assert.equal(seed.seed!.state, 'running')
  await delay(1)
  assert.deepEqual(frame(10), before)
  assert.deepEqual(labels, ['已完成'])
  assert.deepEqual(frame(140), { x: 45, y: 90, w: 250, h: 250 })
  assert.deepEqual(frame(280), { x: 10, y: 160, w: 320, h: 180 })
  frame(1400)
  assert.deepEqual(labels, [])
  assert.equal(node.resultAt, undefined)
})

test('a manual link distinguishes new files from results that already have a visible node', async t => {
  const seed: Entry = { ...file, name: 'photo.seed.json', id: 'seed', fileType: 'text', path: '/project/photo.seed.json',
    seed: { kind: 'image', state: 'draft', phase: '草稿' } }
  for (const existing of [true, false]) {
    const f = fixture()
    t.after(() => f.engine.dispose())
    f.engine.workbench = true
    f.entries(existing ? [seed, file] : [seed])
    f.engine.setRoot(root); await f.engine.refreshLoaded()
    f.entries([{ ...seed, seed: { ...seed.seed!, state: 'linked', result: file.name } }, file])
    await f.engine.refreshLoaded()
    const node = (f.engine as unknown as { root: import('../src/renderer/src/canvas/engine.ts').Node }).root.children![0]
    assert.equal(node.entry?.seedSlot?.manual, true)
    assert.equal(node.seedReveal?.card.state, existing ? undefined : 'linked')
    assert.equal(node.resultAt, undefined)
  }
})

test('marquee inside a compact folder, drag the gap, group on disk, then undo without changing siblings or zoom', async t => {
  const { promises: fs } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { listDir, makeDir, moveEntry, removeEmptyDir, statEntry } = await import('../src/main/localSource.ts')
  const { readLayout, saveLayouts } = await import('../src/main/layoutRepository.ts')
  const { createCanvasGroup, undoCanvasTransfer, redoCanvasTransfer } = await import('../src/core/canvasGroups.ts')
  const work = await fs.mkdtemp(join(tmpdir(), 'canvas-select-'))
  t.after(() => fs.rm(work, { recursive: true, force: true }))
  const art = join(work, 'art')
  await fs.mkdir(art)
  for (const name of ['A.md', 'B.md']) await fs.writeFile(join(art, name), name)
  const host = { list: listDir, mkdir: makeDir, move: moveEntry, rmdirEmpty: removeEmptyDir, readLayout, saveLayouts }
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  let selection: Entry[] = [], menu: Entry[] = [], references: Entry[] = []
  const f = fixture(undefined, {
    onMultiSelect: entries => { selection = entries },
    onContextMenu: event => { menu = event.selection ?? [] },
    onAgentDrag: (_, event, files) => {
      if (!event || event.clientX >= 0) return false
      if (event.type === 'pointerup') references = files ?? []
      return true
    },
    onMove: () => assert.fail('a layout drag should never move the source files'),
  })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  Object.assign(f.source, host)
  f.engine.workbench = true
  f.engine.cfg.expand = 400
  f.engine.setRoot((await statEntry(work))!)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: .3 }, { width: 1400, height: 900 })
  const frame = () => render(performance.now())
  const pointer = (type: string, x: number, y: number) => f.canvas.dispatchEvent(Object.assign(new Event(type), {
    button: type === 'contextmenu' ? 2 : 0, pointerId: 1, clientX: x, clientY: y,
  }))
  frame()
  await f.engine.refreshLoaded()
  frame()
  const dir = f.engine.rectOf(art)!
  assert.equal(dir.expanded, false)
  const names = ['A.md', 'B.md']
  const cards = () => names.map(name => f.engine.rectOf(join(art, name))!)
  const [a, b] = cards()
  const { groupBarPosition } = await import('../src/renderer/src/canvas/selectionLayout.ts')
  const barPositions: { x: number; y: number }[] = []
  const unsubscribe = f.engine.subscribeSelectionFrame((rect, w, h) => {
    barPositions.push(groupBarPosition(rect, w, h, 360, 42))
  })
  pointer('pointerdown', a.x + 4, a.y - 8)
  pointer('pointermove', b.x + b.w / 2, b.y + 10)
  frame()
  assert.equal(selection.length, 0, 'the marquee is only a preview until release')
  pointer('pointerup', b.x + b.w / 2, b.y + 10)
  frame()
  assert.deepEqual(selection.map(e => e.name), names)
  const start = barPositions.at(-1)!
  assert.equal(start.y + 42 + 10, Math.round(a.y - 6))
  assert.equal(start.x + 180, Math.round((a.x + b.x + b.w) / 2))
  const x = (a.x + a.w + b.x) / 2, y = a.y + a.h / 2
  pointer('pointermove', x, y)
  assert.equal(f.canvas.classList.contains('selection-move'), true)
  pointer('pointerdown', x, y)
  pointer('pointermove', x + 12, y + 5)
  frame()
  assert.equal(barPositions.at(-1)!.x, start.x + 12)
  assert.equal(barPositions.at(-1)!.y, start.y + 5)
  unsubscribe()
  pointer('pointerup', x + 16, y + 7)
  await until(() => !f.engine.layoutEditor.interacting)
  await f.engine.refreshLoaded()
  frame()
  const moved = cards()
  for (const [i, r] of moved.entries()) {
    assert.ok(Math.abs(r.x - [a, b][i].x - 16) < 1e-6)
    assert.ok(Math.abs(r.y - [a, b][i].y - 7) < 1e-6)
  }
  const layoutBeforeDrop = await readLayout(art)
  pointer('pointerdown', moved[0].x + 10, moved[0].y + 10)
  pointer('pointermove', moved[0].x + 30, moved[0].y + 20)
  pointer('pointermove', -30, y)
  pointer('pointerup', -30, y)
  frame()
  assert.deepEqual(references.map(e => e.name), names)
  assert.deepEqual(cards(), moved)
  assert.deepEqual(await readLayout(art), layoutBeforeDrop)
  pointer('contextmenu', moved[0].x + 10, moved[0].y + 10)
  assert.deepEqual(menu.map(e => e.name), names)
  assert.equal(selection.length, 2)
  const before = await readLayout(art)
  const group = await createCanvasGroup(host, selection, '新建分组', f.engine.groupPlacement())
  f.engine.clearSelection()
  await f.engine.afterGroup(art, group.to)
  await f.engine.refreshLoaded()
  frame()
  assert.equal(f.engine.navigation.moving, false)
  for (const [i, name] of names.entries()) {
    const path = join(group.to, name)
    assert.equal(await fs.readFile(path, 'utf8'), name)
    const pos = f.engine.rectOf(path)!
    assert.ok(Math.abs(pos.x - moved[i].x) < 1e-6 && Math.abs(pos.y - moved[i].y) < 1e-6)
  }
  await undoCanvasTransfer(host, group)
  assert.deepEqual((await readLayout(art)).document, before.document)
  assert.deepEqual((await fs.readdir(art)).sort(), [...names, 'layout.json'])
  const replay = await redoCanvasTransfer(host, group)
  for (const name of names) assert.equal(await fs.readFile(join(replay.to, name), 'utf8'), name)
  await undoCanvasTransfer(host, replay)
  assert.deepEqual((await readLayout(art)).document, before.document)
})

test('dragging a folder by its header snaps a pair, Shift releases it and cancel restores both frames', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(undefined, { onMove: () => assert.fail('alignment cannot transfer files') })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const dirs = ['A', 'B'].map(name => ({ ...root, id: name, path: root.path + '/' + name, name }))
  f.source.list = async path => path === root.path ? dirs : []
  f.source.saveLayouts = async () => assert.fail('cancel cannot write layout')
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 500, y: 350, zoom: 1 }, { width: 1400, height: 900 })
  const frame = () => render(performance.now())
  const rects = () => dirs.map(dir => f.engine.rectOf(dir.path)!)
  const pointer = (type: string, clientX: number, clientY: number, shiftKey = false) => {
    f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX, clientY, shiftKey }))
    frame()
  }
  frame()
  const [a, b] = rects()
  pointer('pointerdown', b.x + 36, b.y)
  const gesture = f.engine.layoutEditor.gesture!
  const top = a.y + a.h + 64 * gesture.zoom
  pointer('pointermove', a.x + 38, top + 3)
  assert.ok(gesture.alignment?.guides.some(g => g.spacing))
  assert.ok(Math.abs(rects()[1].y - top) < 1e-6)
  assert.ok(Math.abs(rects()[1].x - a.x) < 1e-6)
  pointer('pointermove', a.x + 38, top + 3, true)
  assert.deepEqual(gesture.alignment.guides, [])
  assert.ok(Math.abs(rects()[1].y - top - 3) < 1e-6)
  pointer('pointermove', a.x + 38, top + 3)
  assert.ok(gesture.alignment.guides.some(g => g.spacing))
  pointer('pointercancel', a.x + 38, top + 3)
  assert.deepEqual(rects(), [a, b])
  assert.equal(f.engine.layoutEditor.interacting, false)
})

test('drag out of a nested folder lifts exactly one level, keeps its contents and supports undo/redo', async t => {
  const fs = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { listDir, makeDir, moveEntry, removeEmptyDir, statEntry } = await import('../src/main/localSource.ts')
  const { readLayout, saveLayouts } = await import('../src/main/layoutRepository.ts')
  const { moveCanvasEntries, undoCanvasTransfer, redoCanvasTransfer } = await import('../src/core/canvasGroups.ts')
  const work = await fs.mkdtemp(join(tmpdir(), 'canvas-lift-'))
  const parent = join(work, '素材'), child = join(parent, '片段'), result = join(work, '片段')
  t.after(() => fs.rm(work, { recursive: true, force: true }))
  await fs.mkdir(child, { recursive: true })
  await fs.writeFile(join(child, '脚本.md'), '一镜到底')
  const host = { list: listDir, mkdir: makeDir, move: moveEntry, rmdirEmpty: removeEmptyDir, readLayout, saveLayouts }
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const moves: Parameters<Callbacks['onMove']>[] = []
  let selected: Entry | null = null
  const f = fixture(entry => { selected = entry }, { onMove: (...args) => { moves.push(args) } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  Object.assign(f.source, host)
  f.engine.workbench = true
  f.engine.setRoot((await statEntry(work))!)
  const frame = () => render(performance.now())
  const pointer = (type: string, clientX: number, clientY: number, shiftKey = false) =>
    f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX, clientY, shiftKey }))
  const zoom = (zoom: number) => f.engine.applyCamera({ x: 500, y: 350, zoom }, { width: 1400, height: 900 })
  zoom(1)
  for (let i = 0; i < 4; i++) { await f.engine.refreshLoaded(); frame() }
  const outer = f.engine.rectOf(parent)!, inner = f.engine.rectOf(child)!
  assert.ok(outer && inner)
  const x = inner.x + 32, y = inner.y, out = outer.x + outer.w + 42
  assert.ok(out < 1400)
  const start = () => {
    pointer('pointerdown', x, y)
    pointer('pointermove', x + 40, y)
    frame()
    assert.equal(f.engine.layoutEditor.gesture?.node.entry?.path, child)
    assert.deepEqual(f.engine.rectOf(parent), outer, 'the parent boundary remains fixed')
  }
  start()
  pointer('pointermove', out, y)
  frame()
  assert.ok(f.engine.layoutEditor.gesture?.exit?.preview)
  pointer('pointermove', x + 16, y)
  assert.equal(f.engine.layoutEditor.gesture?.exit?.preview, undefined)
  pointer('pointermove', out, y, true)
  assert.equal(f.engine.layoutEditor.gesture?.exit?.preview, undefined)
  assert.ok(f.engine.rectOf(parent)!.w > outer.w, 'Shift permits ordinary frame growth')
  pointer('pointercancel', out, y)
  frame()
  assert.deepEqual(f.engine.rectOf(child), inner)
  assert.equal(moves.length, 0)
  assert.equal((await readLayout(parent)).document, null)
  start()
  pointer('pointermove', 700, 28)
  assert.ok(f.engine.layoutEditor.gesture?.exit?.preview)
  pointer('pointercancel', 700, 28)
  frame()
  assert.equal(moves.length, 0)
  // At small scales a visible folder tile belongs to the child, not the parent texture.
  f.engine.cfg.expand = 400
  zoom(.28)
  frame()
  assert.equal(f.engine.rectOf(parent)!.expanded, false)
  const tiny = f.engine.rectOf(child)!
  pointer('pointerdown', tiny.x + 8, tiny.y + 8)
  pointer('pointermove', tiny.x + 44, tiny.y + 8)
  assert.equal(f.engine.layoutEditor.gesture?.node.entry?.path, child)
  pointer('pointercancel', 700, 28)
  zoom(1)
  frame()
  start()
  pointer('pointermove', out, y)
  frame()
  const preview = f.engine.layoutEditor.gesture!.exit!.preview!
  assert.ok(preview.x >= outer.x + outer.w)
  pointer('pointerup', out, y)
  assert.equal(moves.length, 1)
  const [entry, destination, point] = moves[0]
  assert.equal(entry.path, child)
  assert.equal(destination.path, work)
  assert.equal(f.engine.layoutEditor.interacting, false)
  assert.equal((await readLayout(work)).document, null)
  const changes = await f.engine.movePlacement(entry, destination, point!)
  const transfer = await moveCanvasEntries(host, [entry], work, changes)
  await f.engine.afterMove(parent, work, result)
  await f.engine.refreshLoaded()
  frame()
  assert.equal(selected?.path, result)
  assert.equal(await fs.readFile(join(result, '脚本.md'), 'utf8'), '一镜到底')
  assert.equal(f.engine.rectOf(child), null)
  const actual = f.engine.rectOf(result)!
  for (const axis of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(preview[axis] - actual[axis]) < 1e-6,
    axis + ': ' + preview[axis] + ' vs ' + actual[axis])
  assert.equal(f.engine.folderExitFor(selected!), undefined, 'cannot move a top-level folder outside the project')
  await undoCanvasTransfer(host, transfer)
  assert.equal(await fs.readFile(join(child, '脚本.md'), 'utf8'), '一镜到底')
  assert.equal((await readLayout(work)).document, null)
  await redoCanvasTransfer(host, transfer)
  assert.equal(await fs.readFile(join(result, '脚本.md'), 'utf8'), '一镜到底')
})

test('a deep folder exits only to its grandparent, even if the shelf is inside a zoomed-in parent', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const ancestor = { ...root, name: 'A', path: '/project/A', id: 'A', childCount: 1 }
  const parent = { ...ancestor, name: 'B', path: '/project/A/B', id: 'B' }
  const child = { ...parent, name: 'C', path: '/project/A/B/C', id: 'C', childCount: 0 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  f.source.list = async path => [ancestor, parent, child].filter(e => e.path.slice(0, e.path.lastIndexOf('/')) === path)
  f.source.saveLayouts = async () => assert.fail('preview is read-only')
  f.engine.setRoot(root)
  for (let i = 0; i < 5; i++) { await f.engine.refreshLoaded(); render(performance.now()) }
  const exit = f.engine.folderExitFor(child)!
  assert.equal(exit.target.path, ancestor.path)
  assert.equal(exit.destination, 'A')
  assert.equal(f.engine.folderExitFor(ancestor), undefined)
  const { FolderExit } = await import('../src/renderer/src/canvas/folderExit.ts')
  const zoomed = new FolderExit(ancestor, false, { x: -500, y: -700, w: 3000, h: 2200 },
    { x: 120, y: 190, w: 234, h: 132 }, { x: 130, y: 190 }, 720, 500, () => [])
  assert.equal(zoomed.update(360, 90, 0, 0, false), false)
  assert.equal(zoomed.update(360, 32, 0, 0, false), true)
  assert.equal(zoomed.update(360, 32, 0, 0, true), false)
  assert.equal(zoomed.update(360, 32, 0, 0, false), true)
  assert.equal(zoomed.update(366, 112, 0, 0, false), false)
  assert.equal(zoomed.update(-20, 32, 0, 0, false), false)
  assert.equal(zoomed.update(355, 112, -880, 0, false), true)
  assert.equal(zoomed.preview!.x, 345, 'pan keeps the grab point attached to the cursor')
})

test('multi-drag waits for a stable target, preserves spacing and moves one reversible batch', async t => {
  const fs = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { listDir, makeDir, moveEntry, removeEmptyDir, statEntry } = await import('../src/main/localSource.ts')
  const { readLayout, saveLayouts } = await import('../src/main/layoutRepository.ts')
  const { moveCanvasEntries, undoCanvasTransfer, redoCanvasTransfer } = await import('../src/core/canvasGroups.ts')
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const work = await fs.mkdtemp(join(tmpdir(), 'canvas-batch-'))
  const parent = join(work, '素材'), dest = join(work, '成片')
  t.after(() => fs.rm(work, { recursive: true, force: true }))
  for (const dir of [parent, dest]) await fs.mkdir(dir)
  const names = ['01.md', '02.md']
  for (const name of [...names, '留在原位.md']) await fs.writeFile(join(parent, name), name)
  await fs.writeFile(join(dest, '已有.md'), 'existing')
  const host = { list: listDir, mkdir: makeDir, move: moveEntry, rmdirEmpty: removeEmptyDir, readLayout, saveLayouts }
  const slot = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, scale: width / 1000 })
  const initial = [
    { path: work, items: { '素材': slot(50, 155, 410, 287), '成片': slot(520, 155, 420, 294) } },
    { path: parent, items: { '01.md': slot(580, 80, 150, 100), '02.md': slot(810, 85, 162, 110),
      '留在原位.md': slot(28, 90, 180, 120) } },
    { path: dest, items: { '已有.md': slot(400, 280, 200, 140) } },
  ]
  assert.ok((await saveLayouts(initial.map(({ path, items }) => ({
    path, expectedRevision: null, document: { ...emptyLayout(), items },
  })))).ok)
  const snapshots = () => Promise.all(initial.map(async d => (await readLayout(d.path)).document))
  const before = await snapshots()
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, time = performance.now()
  t.mock.method(performance, 'now', () => time)
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const moves: Parameters<Callbacks['onMove']>[] = []
  let selected: Entry[] = []
  const f = fixture(undefined, { onMove: (...args) => { moves.push(args) }, onMultiSelect: entries => { selected = entries } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  Object.assign(f.source, host)
  f.engine.workbench = true
  f.engine.setRoot((await statEntry(work))!)
  const frame = (delta = 16) => render(time += delta)
  f.engine.applyCamera({ x: 500, y: 350, zoom: 1 }, { width: 1400, height: 900 })
  for (let i = 0; i < 4; i++) { await f.engine.refreshLoaded(); frame() }
  const rect = (dir: string, name: string) => f.engine.rectOf(join(dir, name))!
  const center = (r: { x: number; y: number; w: number; h: number }) => ({ clientX: r.x + r.w / 2, clientY: r.y + r.h / 2 })
  const pointer = (type: string, point: ReturnType<typeof center>, keys = {}) =>
    f.canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, ...point, ...keys }))
  const [first, second] = names.map(name => rect(parent, name))
  const still = rect(parent, '留在原位.md'), existing = rect(dest, '已有.md')
  const start = center(first), end = center(existing)
  for (const r of [first, second]) {
    pointer('pointerdown', center(r), { shiftKey: true })
    pointer('pointerup', center(r), { shiftKey: true })
    frame()
  }
  assert.equal(selected.length, 2)
  const drag = (altKey = false) => {
    pointer('pointerdown', start, { altKey })
    pointer('pointermove', end, { altKey })
    frame()
  }
  const shelf = { clientX: 700, clientY: 32 }
  pointer('pointerdown', start)
  pointer('pointermove', shelf)
  frame()
  pointer('pointerup', shelf)
  const lift = moves.pop()
  assert.equal(lift?.[1].path, work)
  assert.equal(lift?.[3]?.length, 2, 'lifting from the selection keeps every member')
  frame()
  drag()
  frame(420)
  pointer('pointermove', end, { shiftKey: true })
  frame()
  assert.equal(f.engine.layoutEditor.gesture?.drop?.target, undefined)
  assert.equal(f.engine.layoutEditor.gesture?.exit?.preview, undefined)
  pointer('pointercancel', end)
  frame()
  drag()
  frame(120)
  pointer('pointerup', end)
  assert.equal(moves.length, 0, 'passing over a sibling does not accidentally lift to root')
  frame()
  drag()
  frame(420)
  pointer('pointercancel', end)
  assert.equal(moves.length, 0)
  frame()
  drag(true)
  pointer('pointerup', end, { altKey: true })
  assert.equal(moves.pop()?.[3]?.length, 2, 'explicit move keeps both files')
  frame()
  drag()
  const ctx = (f.engine as unknown as { ctx: CanvasRenderingContext2D }).ctx
  const outlines: number[][] = []
  let outline: number[] = []
  ctx.roundRect = (x, y, w, h) => { outline = [x, y, w, h] }
  ctx.stroke = () => { if (ctx.strokeStyle === defaultBoard.focus + 'aa') outlines.push(outline) }
  frame(420)
  assert.equal(outlines.length, 2, 'ready state projects each slot before writing files')
  pointer('pointerup', end)
  assert.equal(moves.length, 1)
  const [entry, target, point, entries] = moves[0]
  assert.equal(target.path, dest)
  assert.equal(entries?.length, 2)
  assert.deepEqual(await snapshots(), before)
  const changes = await f.engine.movePlacement(entry, target, point, entries)
  await fs.writeFile(join(dest, names[1]), 'conflict')
  await assert.rejects(moveCanvasEntries(host, entries!, dest, changes), /同名/)
  assert.equal(await fs.readFile(join(parent, names[0]), 'utf8'), names[0])
  await fs.unlink(join(dest, names[1]))
  const transfer = await moveCanvasEntries(host, entries!, dest, changes)
  await f.engine.afterMove(parent, dest, transfer.members.map(m => m.path), changes.map(c => c.path))
  frame()
  assert.deepEqual(selected.map(e => e.path).sort(), names.map(name => join(dest, name)))
  const [a, b] = names.map(name => rect(dest, name))
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
  for (const [i, r] of [a, b].entries()) {
    const preview = outlines.sort((x, y) => x[0] - y[0])[i]
    for (const [j, actual] of [r.x, r.y, r.w, r.h].entries()) close(preview[j], actual)
  }
  close(b.x - a.x, second.x - first.x)
  close(b.y - a.y, second.y - first.y)
  close(a.w, first.w)
  close(rect(parent, '留在原位.md').x, still.x)
  close(rect(dest, '已有.md').x, existing.x)
  for (const r of [a, b]) assert.ok(r.x >= existing.x + existing.w || r.x + r.w <= existing.x ||
    r.y >= existing.y + existing.h || r.y + r.h <= existing.y)
  const after = await snapshots()
  assert.ok(after[0]!.items['素材'].width < 410)
  await undoCanvasTransfer(host, transfer)
  assert.deepEqual(await snapshots(), before)
  await redoCanvasTransfer(host, transfer)
  assert.deepEqual(await snapshots(), after)
  for (const name of names) assert.equal(await fs.readFile(join(dest, name), 'utf8'), name)
  await assert.rejects(moveCanvasEntries(host, [(await statEntry(dest))!], join(dest, 'sub')), /自己/)
})

test('folder dwell resets on drift, Shift, changing folders and leaving a target', async () => {
  const { FolderDrop } = await import('../src/renderer/src/canvas/folderDrop.ts')
  const intent = new FolderDrop(['moving'])
  intent.update('moving', 0, 0, 10)
  assert.equal(intent.target, undefined)
  intent.update('a', 0, 0, 20)
  intent.update('a', 10, 0, 390)
  intent.update('a', 11, 0, 420)
  assert.equal(intent.ready('a'), false)
  intent.update('a', 11, 0, 780)
  assert.equal(intent.ready('a'), true)
  assert.equal(intent.ready('b'), false)
  intent.update('b', 11, 0, 800)
  assert.equal(intent.progress, 0)
  intent.update('b', 11, 0, 1220)
  intent.clear()
  assert.equal(intent.ready('b'), false)
  intent.update('b', 11, 0, 1240)
  intent.update(undefined, 11, 0, 1690)
  assert.equal(intent.target, undefined)
})

test('task change highlights only mark new writes and expire without opening collapsed folders', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}, time = performance.now()
  t.mock.method(performance, 'now', () => time)
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  let active = true
  const f = fixture(undefined, { taskActive: (project, dir) => active && project === root.path && dir === root.path })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const labels: string[] = []
  const ctx = (f.engine as unknown as { ctx: CanvasRenderingContext2D }).ctx
  ctx.fillText = text => { if (text === '新增' || text === '已更新') labels.push(text) }
  const note = { ...file, fileType: 'text' as const, path: '/project/old.md', name: 'old.md' }
  f.entries([note])
  const frame = () => { labels.length = 0; render(time += 16); return [...labels] }
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  assert.deepEqual(frame(), [])
  const next = { ...file, id: 'second', path: '/project/new.md', name: 'new.md', fileType: 'text' as const }
  f.entries([{ ...note, mtime: 2 }, next])
  await f.engine.refreshLoaded()
  assert.deepEqual(frame().sort(), ['新增', '已更新'].sort())
  time += 3400
  assert.deepEqual(frame(), [])
  active = false
  f.entries([{ ...note, mtime: 3 }, next])
  await f.engine.refreshLoaded()
  assert.deepEqual(frame(), [])
  const changes = [{ path: next.path, name: next.name, kind: 'modified' as const }]
  f.engine.markTaskChanges('/project-other', changes)
  assert.deepEqual(frame(), [])
  f.engine.markTaskChanges(root.path, changes)
  assert.deepEqual(frame(), ['已更新'])
  const { TaskChanges } = await import('../src/renderer/src/canvas/taskChanges.ts')
  const marks = new TaskChanges()
  marks.record('/project', '/project/old/shot.jpg', 'added', time)
  assert.equal(marks.get('/project/old', false, time)?.kind, 'modified')
  assert.equal(marks.get('/project/old', true, time), undefined)
  assert.equal(marks.get('/project/old', false, time + 4000), undefined)
})

test('project overview fits saved content independently of empty margins and respects bookmarks and manual navigation', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.ResizeObserver, originalFrame = globalThis.requestAnimationFrame
  let resize = () => {}, render: FrameRequestCallback = () => {}
  globalThis.ResizeObserver = class { constructor(cb: () => void) { resize = cb } observe() {} disconnect() {} } as unknown as typeof ResizeObserver
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.ResizeObserver = original; globalThis.requestAnimationFrame = originalFrame })
  const doc: Entry = { ...file, name: 'note.md', path: '/project/note.md', fileType: 'text' }
  const slot = { x: -1800, y: 500, width: 520, height: 330, scale: .52, id: doc.id }
  const layout = { ...emptyLayout(), canvas: { x: -2500, y: -300, width: 5000, height: 2400 }, items: { [doc.name]: slot } }
  f.source.readLayout = async () => ({ document: structuredClone(layout), revision: 'original' })
  f.source.saveLayouts = async () => assert.fail('auto framing should not persist anything')
  f.engine.workbench = true
  f.engine.bottomInset = 54
  f.entries([doc])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const check = () => {
    const r = f.engine.rectOf(doc.path)!
    assert.ok(Math.abs(r.x + r.w / 2 - f.canvas.clientWidth / 2) < 1e-6)
    assert.ok(Math.abs(r.y + r.h / 2 - (f.canvas.clientHeight - 54) / 2) < 1e-6)
    assert.ok(r.x > 0 && r.y > 0 && r.y + r.h < f.canvas.clientHeight - 54)
    assert.equal(f.engine.currentDir()!.path, root.path)
  }
  check()
  Object.assign(f.canvas, { clientWidth: 490, clientHeight: 720 }); resize()
  check()
  const saved = { path: root.path, id: root.id, x: .31, y: .47, zoom: 1.24 }
  await f.engine.restoreBookmark(saved)
  const restored = f.engine.bookmark()!
  for (const key of ['x', 'y', 'zoom'] as const) assert.ok(Math.abs(saved[key] - restored[key]) < 1e-6)
  f.entries([{ ...doc, mtime: 3 }]); await f.engine.refreshLoaded()
  assert.deepEqual(f.engine.bookmark(), restored)
  f.engine.overview()
  await delay(4); render(performance.now())
  check()
  assert.deepEqual(f.engine.captureScene()!.directories[0].layout.items[doc.name].x, slot.x)
})

test('canvas generation strip tracks each projected shot once, keeps focus and reads no extra files', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  let strip: import('../src/renderer/src/canvas/generationGroup.ts').GenerationGroup | undefined
  let selection: Entry | null = null
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  const f = fixture(entry => { selection = entry }, { onStats: stats => { strip = stats.generation } })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  f.engine.workbench = true
  const seeds: Entry[] = ['first', 'second', 'third'].map((name, i) => ({
    ...file, id: name, path: '/project/' + name + '.seed.json', name: name + '.seed.json', fileType: 'text',
    seed: { kind: 'image', state: i === 0 ? 'running' : i === 1 ? 'interrupted' : 'draft',
      phase: i === 0 ? '正在生成图片' : i === 1 ? '查询中断' : '草稿' },
  }))
  let entries: Entry[] = [...seeds, { ...file, id: 'ref', name: 'ref.png', path: '/project/ref.png' }]
  let reads = 0
  f.source.list = async () => { reads++; return entries }
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const sample = () => {
    for (let i = 0; i < 10; i++) render(performance.now())
    return strip
  }
  const start = sample()!
  assert.deepEqual(start.items.map(item => item.tone), ['active', 'issue', 'draft'])
  assert.deepEqual([start.active, start.issues, start.ready], [1, 1, 0])
  const first = start.items[0], before = f.engine.cameraView(), initialReads = reads
  f.engine.highlightGeneration(start.id, first.id)
  assert.equal(sample(), start, 'frame updates reuse the directory projection')
  assert.equal(selection, null)
  assert.deepEqual(f.engine.cameraView(), before)
  f.engine.highlightGeneration(start.id)
  f.engine.focusGeneration(start.id, first.id)
  assert.equal(selection?.path, seeds[0].path)
  assert.equal(reads, initialReads)
  entries = [{ ...seeds[0], seed: { ...seeds[0].seed!, state: 'succeeded', result: file.name } }, ...entries.slice(1), file]
  await f.engine.refreshLoaded()
  const next = sample()!
  assert.equal(next.items.length, 3)
  assert.equal(next.items[0].id, first.id)
  assert.equal(next.items[0].path, file.path)
  assert.equal(selection?.path, file.path)
  assert.deepEqual([next.active, next.issues, next.ready], [0, 1, 1])
  assert.ok(next.visibleUntil > 0)
  f.engine.focusGeneration(next.id, next.items[1].id)
  assert.equal(selection?.path, seeds[1].path)
  entries = []
  f.engine.setRoot({ ...root, id: 'other' })
  await f.engine.refreshLoaded()
  f.engine.focusGeneration(start.id, first.id)
  assert.equal(selection, null)
  assert.equal(sample(), undefined)
})

test('shot navigation frames nearby material, keeps one selection and does not refetch loaded folders', async t => {
  const before = globalThis.requestAnimationFrame
  let render:FrameRequestCallback=()=>{}, selected: Entry | null = null, reads = 0
  globalThis.requestAnimationFrame = cb => { render=cb; return 1 }
  const f=fixture(entry=>{selected=entry},{onMultiSelect: entries=>assert.equal(entries.length,0)})
  t.after(()=>{f.engine.dispose();globalThis.requestAnimationFrame=before})
  f.engine.workbench=true
  const pending=Promise.withResolvers<Blob|null>()
  f.source.thumbnail=()=>pending.promise
  const video:Entry={...file,id:'clip',path:'/project/clip.mp4',name:'clip.mp4',fileType:'video'}
  f.source.list=async()=>{reads++;return [file,video]}
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const frame=async()=>{await delay(4);render(performance.now())}
  const loaded=reads
  const internal=f.engine as unknown as {root:import('../src/renderer/src/canvas/engine.ts').Node}
  const nodes=internal.root.children!
  for(const [i,n] of nodes.entries()){
    n.s=.1;n.width=1000;n.height=580;n.pos.x=2400+i*115;n.pos.y=700
  }
  const shot={current:()=>true,companion:file.path}
  const start=f.engine.rectOf(file.path)!
  const reveal=f.engine.reveal(video.path,{shot})
  assert.equal(await Promise.race([reveal,delay(200).then(()=> 'blocked on poster')]),null)
  await frame()
  assert.equal(selected?.path,video.path)
  const framed=f.engine.rectOf(file.path)!
  for(const node of nodes) {
    const rect=f.engine.rectOf(node.entry!.path)!
    assert.ok(rect.x>=55 && rect.x+rect.w<=1345 && rect.y>=83 && rect.y+rect.h<=791)
    assert.ok(rect.w>180)
    assert.ok(Number.isFinite(node.flashAt))
  }
  assert.equal(reads,loaded)
  await f.engine.reveal(video.path,{shot})
  assert.equal(f.engine.navigation.moving,false,'an already readable pair stays still')
  assert.deepEqual(f.engine.rectOf(file.path),framed)
  f.engine.back();await frame()
  assert.ok(Math.abs(f.engine.rectOf(file.path)!.x-start.x)<1e-5)
  assert.equal(f.engine.navigation.canBack,false)
  nodes.find(n=>n.entry?.id===file.id)!.pos.x=-12000
  await f.engine.reveal(video.path,{shot});await frame()
  assert.ok(f.engine.rectOf(video.path)!.w>=319,'a distant frame never shrinks the main clip into a speck')
})

test('a pending shot lookup cannot override a newer choice and a projected seed resolves to its result', async t=>{
  let selected:Entry|null=null
  const f=fixture(e=>{selected=e})
  t.after(()=>f.engine.dispose())
  f.engine.workbench=true
  const seed: Entry={...file,id:'seed',name:'photo.seed.json',path:'/project/photo.seed.json',fileType:'text',
    seed:{kind:'image',state:'succeeded',phase:'已完成',result:file.name,aspectRatio:'16:9',promptPreview:'lake'}}
  const other:Entry={...file,id:'text',fileType:'text',path:'/project/other.md',name:'other.md'}
  const waiting=Promise.withResolvers<Blob|null>()
  let requested=false, active=true
  const folder={...root,id:'slow',name:'slow',path:'/project/slow'}
  const read=Promise.withResolvers<Entry[]>()
  f.source.thumbnail=()=>waiting.promise
  f.source.list=async path=>{
    if(path===folder.path){requested=true;return read.promise}
    return [seed,file,other,folder]
  }
  f.engine.setRoot(root)
  const first=f.engine.reveal(folder.path+'/photo.png',{shot:{current:()=>active}})
  await until(()=>requested)
  active=false
  await f.engine.reveal(other.path,{shot:{current:()=>true}})
  read.resolve([{...file,path:folder.path+'/photo.png',id:'late'}])
  await first
  assert.equal(selected?.path,other.path)
  assert.equal(await f.engine.reveal(seed.path,{shot:{current:()=>true}}),null)
  assert.equal(selected?.path,file.path)
  assert.equal(selected?.seedSlot?.path,seed.path)
  waiting.resolve(null)
})

test('a new shot can beat its watcher without refreshing unrelated folders',async t=>{
  const f=fixture()
  t.after(()=>f.engine.dispose())
  const dir={...root,id:'a',path:'/project/a',name:'a'}
  const sibling={...root,id:'b',path:'/project/b',name:'b'}
  const fresh={...file,path:dir.path+'/'+file.name}
  let added=false
  const reads:string[]=[]
  f.source.list=async path=>{reads.push(path);return path===root.path?[dir,sibling]:path===dir.path&&added?[fresh]:[]}
  f.engine.setRoot(root);await f.engine.refreshLoaded()
  await f.engine.reveal(dir.path);await f.engine.reveal(sibling.path)
  await f.engine.refreshLoaded()
  added=true;reads.length=0
  assert.equal(await f.engine.reveal(fresh.path,{shot:{current:()=>true}}),null)
  assert.ok(f.engine.rectOf(fresh.path))
  assert.ok(!reads.includes(sibling.path))
  assert.equal(reads.filter(path=>path===dir.path).length,1)
})

import { parsePreferences } from '../src/core/preferences.ts'
test('folder visibility refreshes the canvas without deleting tabs or discarding hidden layout slots', async t => {
  const removed: string[] = []
  const f = fixture(() => {}, { onEntryChange: (e, next) => { if (!next) removed.push(e.name) } })
  t.after(() => f.engine.dispose())
  const folder = { ...root, name: '草稿', id: 'draft', path: '/project/草稿' }
  const slot = { id: 'draft', x: 34, y: 30, width: 210, height: 180 }
  f.source.readLayout = async () => ({ revision: '1', document: {
    format: 'canvas-file-browser/layout', version: 1, items: { 草稿: slot },
  } })
  f.entries([folder, file])
  f.engine.workbench = true
  const configure = (hiddenFolders: string[]) => f.engine.configureWorkbench(parsePreferences({ hiddenFolders }), false, 'zh-CN')
  configure([])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  assert.ok(f.engine.rectOf(folder.path))
  configure(['草稿'])
  await until(() => !f.engine.rectOf(folder.path))
  assert.ok(f.engine.rectOf(file.path))
  assert.deepEqual(removed, [])
  const { root: node } = f.engine as unknown as { root: import('../src/renderer/src/canvas/engine.ts').Node }
  assert.deepEqual(f.engine.layoutEditor.document(node).items['草稿'], slot)
  configure([])
  await until(() => !!f.engine.rectOf(folder.path))
})

test('100 levels preserve the selected file on screen, even with a small cache and navigation history', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  f.engine.workbench = true
  f.engine.cfg.cache = 50
  const target = root.path + '/d'.repeat(100) + '/target.bin'
  let reads = 0
  const internal = f.engine as unknown as {
    frame(): void
    fly: { t0: number } | null
    drawnFiles: Array<{ node: { entry: Entry } }>
    evictIfNeeded(): void
  }
  f.source.list = async dir => {
    reads++
    if (reads % 10 === 0) internal.evictIfNeeded()
    const folders = dir + '/target.bin' === target
      ? [{ ...file, id: target, path: target, name: 'target.bin' }]
      : [{ ...root, name: 'd', id: dir + '/d', path: dir + '/d', childCount: 101 }]
    return [...folders, ...Array.from({ length: 100 }, (_, i) => ({
      ...file, id: dir + i, name: 's' + i, path: dir + '/s' + i, fileType: 'doc' as const,
    }))]
  }
  f.engine.setRoot(root)
  assert.equal(await f.engine.reveal(target), null)
  assert.equal(reads, 101)
  function land() {
    assert.ok(internal.fly)
    internal.fly.t0 = -Infinity
    internal.frame()
  }
  land()
  const rect = f.engine.rectOf(target)!
  assert.ok(Math.abs(rect.x + rect.w / 2 - 700) < 1)
  assert.ok(Math.abs(rect.y + rect.h / 2 - (84 + 900 - 110) / 2) < 1)
  assert.ok(internal.drawnFiles.some(hit => hit.node.entry?.path === target))
  f.engine.back()
  land()
  assert.equal(f.engine.currentDir()?.path, root.path)
  f.engine.forward()
  land()
  assert.ok(internal.drawnFiles.some(hit => hit.node.entry?.path === target))
})

test('large folder refresh merges coalesced hints and rechecks everything on an unknown change', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  const entries = Array.from({ length: 600 }, (_, i) => ({
    ...file, name: i + '.png', path: root.path + '/' + i + '.png', id: String(i),
  }))
  let full = 0
  const partial: string[][] = []
  f.source.list = async () => { full++; return [...entries] }
  f.source.listUpdates = async (_, names) => {
    partial.push(names)
    return { names: entries.map(e => e.name), changed: entries.filter(e => names.includes(e.name)) }
  }
  f.engine.setRoot(root)
  await until(() => !!f.engine.cachedFiles(root.path))
  entries[1] = { ...entries[1], size: 19 }
  entries[2] = { ...entries[2], size: 82 }
  f.changed(['1.png'])
  f.changed(['2.png', '1.png'])
  await until(() => f.engine.cachedFiles(root.path)?.[2].size === 82)
  assert.equal(f.engine.cachedFiles(root.path)?.[1].size, 19)
  assert.deepEqual(partial, [['1.png', '2.png']])
  assert.equal(full, 1)
  f.changed(['1.png'])
  f.changed()
  await until(() => full === 2)
  assert.equal(partial.length, 1)
  entries[3] = { ...entries[3], name: 'moved.png', path: root.path + '/moved.png' }
  f.changed(['3.png'])
  await until(() => f.engine.cachedFiles(root.path)?.[3].name === 'moved.png')
  assert.equal(full, 3)
})

test('deep cloud navigation consumes one branch without reading each level again', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  const dirs = Array.from({length: 8}, (_, i) => ({
    ...root, id: 'd' + i, name: 'd', path: root.path + '/d'.repeat(i + 1),
  }))
  const target: Entry = { ...file, fileType: 'text', name: 'a.txt', path: dirs.at(-1)!.path + '/a.txt' }
  let batches = 0
  f.source.list = async path => {
    assert.equal(path, root.path)
    return [dirs[0]]
  }
  f.source.readBranch = async (from, to) => {
    batches++
    assert.equal(from, dirs[0].path)
    assert.equal(to, target.path)
    return dirs.map((dir,i) => ({
      path: dir.path, entries: [dirs[i+1] ?? target], snapshot: { document: null, revision: null },
    }))
  }
  f.engine.setRoot(root)
  assert.equal(await f.engine.reveal(target.path), null)
  assert.equal(batches, 1)
  assert.ok(f.engine.rectOf(target.path))
})

test('cloud overview navigates directly into one unseen group and preserves its file across refresh', async t => {
  const f = fixture()
  t.after(() => f.engine.dispose())
  const folder = {...root,childCount:2000}
  const buckets = Array.from({length:10},(_,i)=>({name:'month '+i,offset:i*200,count:200}))
  let reads = 0
  const target = {...file,fileType:'text' as const,name:'end.txt',path:root.path+'/end.txt'}
  f.source.regions = {
    overview: async () => ({ entries:[], snapshot:{document:null,revision:null}, index:{directory:root.id,version:1,buckets} }),
    files: async (_path,_index,bucket) => {
      reads++
      assert.equal(bucket.offset,1800)
      return Array.from({length:200},(_,i)=> i===199 ? target :
        {...target,id:String(i),name:i+'.txt',path:root.path+'/'+i+'.txt'})
    },
    position: async () => 1999,
  }
  f.source.list = async () => assert.fail('must not download the whole directory')
  f.engine.workbench = true
  f.engine.setRoot(folder)
  await f.engine.refreshLoaded()
  assert.equal(reads,0)
  assert.equal(await f.engine.reveal(target.path),null)
  const before = f.engine.rectOf(target.path)
  assert.ok(before)
  assert.equal(reads,1)
  await f.engine.refreshLoaded()
  assert.deepEqual(f.engine.rectOf(target.path),before)
  assert.equal(reads,2)
})

test('large free layouts keep layer hits in sync during drag, cancellation and external layout replacement', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = callback => { render = callback; return 1 }
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const layout = emptyLayout()
  const files = Array.from({ length: 1600 }, (_, i) => {
    const name = i + '.png'
    layout.items[name] = { x: i % 40 * 250, y: Math.floor(i / 40) * 160, width: 200, height: 120, scale: 1 }
    return { ...file, id: String(i), path: root.path + '/' + name, name }
  })
  let revision = 'first'
  f.entries(files)
  f.source.readLayout = async () => ({ document: structuredClone(layout), revision })
  f.source.saveLayouts = async () => ({ ok: false, error: 'read only' })
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 5100, y: 3260, zoom: 1 }, { width: 1400, height: 900 })
  const internals = f.engine as unknown as {
    root: import('../src/renderer/src/canvas/engine.ts').Node
    drawnFiles: { node: import('../src/renderer/src/canvas/engine.ts').Node }[]
    childAt(dir: unknown, x: number, y: number): { name: string } | undefined
  }
  const hit = () => {
    render(performance.now())
    return internals.childAt(internals.root, 5100, 3260)?.name
  }
  assert.equal(hit(), '820.png')
  const moving = internals.root.children![0]
  const editor = f.engine.layoutEditor
  assert.ok(editor.begin(moving, false, 0, 0, 1, [moving]))
  editor.move(5000, 3200, true)
  assert.equal(hit(), '0.png')
  assert.ok(internals.drawnFiles.some(h => h.node === moving))
  editor.cancel()
  assert.equal(hit(), '820.png')
  assert.ok(!internals.drawnFiles.some(h => h.node === moving))
  layout.items['0.png'] = { ...layout.items['820.png'], z: 2 }
  revision = 'second'
  await f.engine.refreshLoaded()
  assert.equal(hit(), '0.png')
  assert.equal(internals.drawnFiles.at(-1)?.node.name, '0.png')
})

test('idle workbench wakes for a delayed thumbnail, selection, an external file write and view restoration', async t => {
  const original = {
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
    createImageBitmap: globalThis.createImageBitmap,
  }
  let serial = 0, reads = 0, paints = 0
  const queue = new Map<number, FrameRequestCallback>()
  globalThis.requestAnimationFrame = cb => { queue.set(++serial, cb); return serial }
  globalThis.cancelAnimationFrame = id => { queue.delete(id) }
  globalThis.createImageBitmap = (async () => ({ width: 240, height: 120, close() {} })) as typeof createImageBitmap
  const f = fixture()
  t.after(() => { f.engine.dispose(); Object.assign(globalThis, original) })
  const flush = () => {
    assert.equal(queue.size, 1)
    const [id, cb] = queue.entries().next().value!
    queue.delete(id)
    cb(performance.now())
    assert.equal(queue.size, 0, 'a static scene must not request another animation frame')
  }
  const blob = Promise.withResolvers<Blob>()
  f.source.thumbnail = () => { reads++; return blob.promise }
  f.engine.workbench = true
  f.engine.subscribePaint(() => paints++)
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.applyCamera({ x: 600, y: 360, zoom: .3 }, {width:1400,height:900})
  flush()
  assert.equal(reads, 1)
  blob.resolve(new Blob(['bitmap']))
  await until(() => queue.size === 1)
  flush()
  assert.equal(reads, 1)
  f.engine.selectEntry(file)
  f.engine.clearSelection()
  flush()
  const added = { ...file, name: 'extra.bin', path: '/project/extra.bin', fileType: 'doc' as const, id: 'extra' }
  f.entries([file, added])
  f.changed()
  await until(() => !!f.engine.rectOf(added.path))
  flush()
  await f.engine.refreshLoaded()
  assert.equal(queue.size, 0, 'an unchanged listing stays idle')
  const before = paints
  f.engine.suspended = true
  flush()
  assert.equal(paints, before)
  f.engine.suspended = false
  flush()
  assert.equal(paints, before + 1)
  f.engine.setConfig('thumb', 48)
  f.engine.dispose()
  assert.equal(queue.size, 0)
})

test('resizing a workbench pane keeps the previous pixels until the next paint and coalesces bitmap writes', async t => {
  const original = globalThis.ResizeObserver, originalFrame = globalThis.requestAnimationFrame
  let resize = () => {}, render: FrameRequestCallback = () => {}
  globalThis.ResizeObserver = class { constructor(cb: () => void) { resize = cb } observe() {} disconnect() {} } as unknown as typeof ResizeObserver
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  let selected: string | undefined
  const f = fixture(entry => { selected = entry?.path })
  t.after(() => { f.engine.dispose(); globalThis.ResizeObserver = original; globalThis.requestAnimationFrame = originalFrame })
  f.engine.workbench = true
  const writes: string[] = []
  let blank = true
  for (const dimension of ['width', 'height'] as const) {
    let value = 0
    Object.defineProperty(f.canvas, dimension, {
      get: () => value,
      set: (v: number) => { blank = true; value = v; writes.push(dimension) },
    })
  }
  const ctx = (f.engine as unknown as { ctx: CanvasRenderingContext2D }).ctx
  ctx.fillRect = () => { blank = false }
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.selectEntry(file)
  render(performance.now())
  assert.equal(blank, false)
  writes.length = 0
  for (const width of [1350, 1200, 1100, 1180, 1310, 1400]) {
    for (const clientWidth of [width - 10, width - 3, width]) {
      Object.assign(f.canvas, { clientWidth })
      resize()
      assert.equal(blank, false, 'observer must not present an empty bitmap')
    }
    render(performance.now())
    assert.equal(blank, false)
    assert.equal(f.canvas.width, width)
    assert.deepEqual(writes.splice(0), ['width'])
    assert.equal(selected, file.path)
  }
})

test('moving a nested table retains sibling previews and pending reads, including the watcher echo and undo', async t => {
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const { TextDoc } = await import('../src/renderer/src/canvas/text.ts')
  const { parseCsv } = await import('../src/core/csvTable.ts')
  const oldRAF = globalThis.requestAnimationFrame, oldMini = TextDoc.prototype.renderMini
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  TextDoc.prototype.renderMini = async () => {}
  const f = fixture()
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = oldRAF; TextDoc.prototype.renderMini = oldMini })
  const folder = { ...root, id:'nested', name:'nested', path:'/project/nested', childCount:3 }
  const tables = ['shots.csv','notes.tsv','cost.csv'].map(name => ({
    ...file, name, id:name, fileType:'text' as const, path:folder.path+'/'+name,
  }))
  const snapshots = new Map([
    [root.path, {revision:'root', document:{...emptyLayout(),items:{nested:{x:60,y:60,width:850,height:595,scale:.85}}}}],
    [folder.path, {revision:'initial', document:{...emptyLayout(),items:Object.fromEntries(tables.map((e,i) =>
      [e.name,{x:60+i*300,y:150,width:240,height:170,scale:.24}]))}}],
  ])
  const reads: string[] = []
  const slow = Promise.withResolvers<void>()
  let saves = 0
  f.source.list = async path => path === root.path ? [folder] : tables
  f.source.readLayout = async path => structuredClone(snapshots.get(path)!)
  f.source.saveLayouts = async writes => {
    saves++
    const saved = writes.map(w => ({ path:w.path, snapshot:{document:structuredClone(w.document), revision:String(saves)} }))
    for (const s of saved) snapshots.set(s.path, s.snapshot)
    return {ok:true, snapshots:saved}
  }
  f.source.readCsv = async path => {
    reads.push(path)
    if (path === tables[2].path) await slow.promise
    const text = '标题\n镜头'
    return {text,data:parseCsv(text),schema:{version:1,columns:[]}, revision:null}
  }
  const texts = (f.engine as any).texts
  const frame = async () => { await delay(4); render(performance.now()) }
  const pointer = (type:string,x:number,y:number) => f.canvas.dispatchEvent(Object.assign(new Event(type),
    {button:0,pointerId:1,clientX:x,clientY:y}))
  f.engine.workbench = true
  f.engine.setRoot(root)
  await f.engine.refreshLoaded(); await frame()
  await f.engine.reveal(folder.path); await frame(); await f.engine.refreshLoaded(); await frame()
  const get = () => tables.map(e => texts.get(e))
  await until(() => get().slice(0,2).every(doc => doc instanceof TextDoc))
  const [first,second] = get()
  const r = f.engine.rectOf(tables[0].path)!
  const x = r.x + r.w/2, y = r.y + r.h/2
  pointer('pointerdown', x, y)
  pointer('pointermove', x+15, y+45)
  pointer('pointerup', x+15, y+45)
  await until(() => saves===1 && !f.engine.layoutEditor.interacting)
  await f.engine.refresh([folder.path], new Map([[folder.path, new Set(['.canvas'])]]))
  assert.equal(get()[0], first)
  assert.equal(get()[1], second)
  slow.resolve()
  await until(() => get()[2] instanceof TextDoc)
  const third = get()[2]
  await f.engine.layoutEditor.undo()
  await f.engine.refreshLoaded()
  assert.equal(saves,2)
  assert.equal(get()[0],first)
  assert.equal(get()[1],second)
  assert.equal(get()[2],third)
  assert.equal(reads.length,3)
})

test('only tables depending on a changed schema or attachment refresh, keeping the last valid preview', async t => {
  const { TextDoc } = await import('../src/renderer/src/canvas/text.ts')
  const { parseCsv } = await import('../src/core/csvTable.ts')
  const oldMini = TextDoc.prototype.renderMini
  TextDoc.prototype.renderMini = async () => {}
  const f = fixture()
  t.after(() => { f.engine.dispose(); TextDoc.prototype.renderMini = oldMini })
  const a = {...file, id:'a', fileType:'text' as const, path:'/project/a.csv', name:'a.csv'}
  const b = {...a, id:'b', path:'/project/b.tsv', name:'b.tsv'}
  const schema = {...a, id:'schema', name:'a.csv.schema.json', path:a.path+'.schema.json', fileType:'code' as const}
  const reads: string[] = []
  f.source.readCsv = async path => {
    reads.push(path)
    const text = path===a.path ? '图片\nphoto.png' : '编号\n01'
    return {text,data:parseCsv(text),schema:{version:1,columns:[]},revision:null}
  }
  f.source.csvAttachments = async () => [{reference:file.name,path:file.path}]
  f.entries([a,b,file])
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  const get = (entry:Entry) => (f.engine as any).texts.get(entry)
  await until(() => get(a) instanceof TextDoc && get(b) instanceof TextDoc)
  const initial = get(a), sibling = get(b)
  f.entries([a,b,file,schema])
  await f.engine.refreshLoaded()
  assert.equal(get(a),initial)
  await until(() => get(a)!==initial)
  const next = get(a)
  const modified = {...file, mtime:2}
  f.entries([a,b,modified,schema])
  await f.engine.refreshLoaded()
  assert.equal(get(a),next)
  await until(() => get(a)!==next)
  assert.equal(get(b),sibling)
  assert.deepEqual(reads,[a.path,b.path,a.path,a.path])
  const cloud = {...b,csvRevision:'new'}
  f.entries([a,cloud,modified,schema])
  await f.engine.refreshLoaded()
  assert.equal(get(cloud),sibling)
  await until(() => get(cloud)!==sibling)
  assert.equal(reads.length,5)
})

test('changing skin repaints without listing the project again, losing selection or moving the camera', async t => {
  const original = globalThis.requestAnimationFrame
  let render: FrameRequestCallback = () => {}
  globalThis.requestAnimationFrame = cb => { render = cb; return 1 }
  let selection: Entry | null = null
  const f = fixture(entry => { selection = entry })
  t.after(() => { f.engine.dispose(); globalThis.requestAnimationFrame = original })
  const list = t.mock.method(f.source,'list')
  f.engine.workbench = true
  f.engine.configureWorkbench(parsePreferences(null),false,'zh-CN')
  f.engine.setRoot(root)
  await f.engine.refreshLoaded()
  f.engine.selectEntry(file)
  render(performance.now())
  const before = f.engine.bookmark(), bounds = f.engine.rectOf(file.path), reads = list.mock.callCount()
  assert.ok(before && bounds && reads > 0)
  f.engine.configureWorkbench(parsePreferences({ darkSkin:'midnight', canvasColor:'#f1f2f3' }),true,'zh-CN')
  render(performance.now())
  await delay(150)
  assert.equal(list.mock.callCount(),reads)
  assert.deepEqual(f.engine.bookmark(),before)
  assert.deepEqual(f.engine.rectOf(file.path),bounds)
  assert.equal(selection?.path,file.path)
})
