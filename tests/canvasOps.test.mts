import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arrangeFolder, clustersOf, overlapping, placeItems, withLayout, type CanvasFolder } from '../src/core/canvasArrange.ts'
import { emptyLayout, type DirectoryLayout } from '../src/core/directoryLayout.ts'
import { applyPatch, diffLayout, invertPatch } from '../src/core/layoutPatch.ts'
import type { CanvasActivity } from '../src/core/canvasOps.ts'
import type { AgentSession } from '../src/core/agent.ts'
import { CanvasLog } from '../src/main/canvas/log.ts'
import { CanvasService } from '../src/main/canvas/service.ts'
import { CANVAS_INSTRUCTIONS, canvasTools } from '../src/main/canvas/tools.ts'
import { FileOperations } from '../src/main/fileOperations.ts'
import { listDir } from '../src/main/localSource.ts'
import { readProjectLayout } from '../src/main/projectLayout.ts'
import { AgentMotion } from '../src/renderer/src/canvas/agentMotion.ts'
import { cursorColor, followSessions, removeCursor, renameWork, showActivity, useCursors, workingFile } from '../src/renderer/src/agentCanvas/cursors.ts'

const box = (x: number, y: number, width = 100, height = 70) => ({ x, y, width, height, scale: width / 1000 })
const layout = (items: DirectoryLayout['items'], extra = {}): DirectoryLayout => ({ ...emptyLayout(), items, ...extra })

test('a patch names only what was touched and lands on a layout that others have changed', () => {
  const before = layout({ a: box(0, 0), b: box(200, 0), c: box(400, 0) })
  const mine = layout({ a: box(10, 300), b: box(200, 0), c: box(400, 0) })
  const patch = diffLayout(before, mine)
  assert.deepEqual(patch.map(e => e.at), [['items', 'a']])
  // Spelled-out defaults and rounding are not changes.
  assert.deepEqual(diffLayout(before, layout({ a: { ...box(0, 0), originX: 0, z: 0 }, b: { ...box(200 + 1e-9, 0) }, c: box(400, 0) })), [])
  const theirs = layout({ a: { ...box(0, 0), note: 'kept' }, b: box(200, 900), d: box(1, 1) })
  const merged = applyPatch(theirs, patch)
  assert.equal(merged.document.items.a.y, 300)
  assert.equal(merged.document.items.a.note, 'kept')
  assert.equal(merged.document.items.b.y, 900)
  assert.equal('c' in merged.document.items, false, 'a file that is gone does not come back')
  assert.equal(theirs.items.a.y, 0, 'documents are never edited in place')

  // Taking it back leaves a later change alone.
  const back = applyPatch(merged.document, invertPatch(patch), true)
  assert.deepEqual([back.applied, back.document.items.a.y, back.document.items.b.y], [1, 0, 900])
  merged.document.items.a = box(777, 777)
  assert.deepEqual(applyPatch(merged.document, invertPatch(patch), true).applied, 0)
})
test('patches reach month groups and the frame, and odd names stay plain keys', () => {
  const grouped = (x: number) => layout({}, { canvas: { width: 1000 + x, height: 700 }, grouping: { mode: 'month', groups: { '2026-03': { ...box(x, 0), items: { p: box(x, 5) } } } } })
  const patch = diffLayout(grouped(0), grouped(50))
  assert.equal(patch.length, 3)
  assert.deepEqual(applyPatch(grouped(0), patch).document.grouping!.groups['2026-03'].items!.p.x, 50)
  assert.equal(applyPatch(emptyLayout(), patch).skipped, 2)
  const odd = JSON.parse('{"__proto__":{"x":1,"y":2,"width":3,"height":4}}')
  const result = applyPatch(emptyLayout(), diffLayout(null, layout(odd))).document
  assert.deepEqual(Object.keys(result.items), ['__proto__'])
  assert.equal(({} as { x?: number }).x, undefined)
})

function folder(count: number, over: Partial<CanvasFolder> = {}): CanvasFolder {
  const view = layout({}), items: CanvasFolder['items'] = []
  for (let i = 0; i < count; i++) {
    const dir = i === 0, name = dir ? '子文件夹' : `图 ${i}.png`
    view.items[name] = dir ? { x: 100, y: 100, width: 300, height: 210, scale: .3, originX: -100, originY: 0, id: 'd' } : { ...box(i * 3, i * 2, 90, i % 2 ? 160 : 50), id: String(i) }
    const p = view.items[name]
    items.push({ name, kind: dir ? 'dir' : 'file', type: dir ? undefined : 'image', x: p.x + (p.originX ?? 0) * p.scale!, y: p.y, w: p.width, h: p.height, mtime: 100 - i })
  }
  return { path: '/p', revision: null, view, items, root: false, frame: { x: -50, y: 20, w: 1000, h: 700 }, ...over }
}
const shown = (f: CanvasFolder, next: DirectoryLayout) => f.items.map(i => {
  const p = next.items[i.name], s = p.scale!
  return { ...i, x: p.x + (p.originX ?? 0) * s, y: p.y + (p.originY ?? 0) * s, w: p.width, h: p.height }
})
test('arranging leaves nothing overlapping, keeps proportions and uses the frame', () => {
  for (const count of [1, 2, 5, 24, 140]) for (const columns of [undefined, 3]) for (const root of [false, true]) {
    const f = folder(count, { root }), next = arrangeFolder(f, clustersOf(f, []), columns), now = shown(f, next)
    assert.deepEqual(overlapping(now), [], `${count} items`)
    const left = root ? 0 : -50, top = root ? 0 : 20
    assert.deepEqual(withLayout(f, next).map(i => Math.round(i.x)), now.map(i => Math.round(i.x)))
    for (const [i, item] of now.entries()) {
      assert.ok(item.x >= left + 27.9 && item.x + item.w <= left + 1000 - 27.9, 'inside the frame')
      assert.ok(item.y >= top + 55.9)
      assert.ok(Math.abs(item.w / item.h - f.items[i].w / f.items[i].h) < 1e-6)
    }
    if (!columns) assert.ok(Math.max(...now.map(i => i.y + i.h)) <= top + 700, 'fits without growing')
    if (columns) assert.ok(new Set(now.slice(1).map(i => Math.round(i.x))).size >= Math.min(columns, count - 1))
    parse(next)
  }
})
import { parseDirectoryLayout } from '../src/core/directoryLayout.ts'
const parse = (d: DirectoryLayout) => parseDirectoryLayout(JSON.parse(JSON.stringify(d)))
test('clusters start rows of their own and unnamed items follow', () => {
  const f = folder(8), clusters = clustersOf(f, [['图 7.png', '图 2.png'], ['图 5.png']])
  assert.deepEqual(clusters.map(c => c.length), [2, 1, 1, 4])
  const now = new Map(shown(f, arrangeFolder(f, clusters)).map(i => [i.name, i]))
  assert.ok(now.get('图 7.png')!.x < now.get('图 2.png')!.x)
  assert.ok(now.get('图 5.png')!.y > now.get('图 7.png')!.y + now.get('图 7.png')!.h)
  assert.throws(() => clustersOf(f, [['没有.png']]), /不在这个文件夹里/)
  assert.throws(() => clustersOf(f, [['图 1.png'], ['图 1.png']]), /重复/)
  assert.deepEqual(clustersOf(f, [], 'time')[1].map(i => i.name)[0], '图 7.png')
})
test('placing moves items together, next to another one or to a point', () => {
  const f = folder(5), before = new Map(f.items.map(i => [i.name, i]))
  const next = new Map(shown(f, placeItems(f, ['图 1.png', '图 2.png'], { x: 500, y: 400, width: 186 })).map(i => [i.name, i]))
  assert.equal(next.get('图 1.png')!.x, 500)
  assert.equal(next.get('图 1.png')!.w, 180)
  assert.equal(next.get('图 2.png')!.x, 506)
  assert.deepEqual(next.get('图 3.png'), before.get('图 3.png'))
  const beside = new Map(shown(f, placeItems(f, ['图 4.png'], { beside: '子文件夹', side: 'below' })).map(i => [i.name, i]))
  assert.equal(beside.get('图 4.png')!.x, 70)
  assert.ok(beside.get('图 4.png')!.y > 310)
  // A folder with an origin of its own lands where asked as well.
  assert.equal(shown(f, placeItems(f, ['子文件夹'], { x: 0, y: 0, width: 600 }))[0].x, 0)
})

async function project(t: test.TestContext, window = true) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-ops-')))
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  for (const name of ['a.png', 'b.png', 'c.png', '说明.md']) await fs.writeFile(join(root, name), name)
  const files = new FileOperations(() => root, { read: async () => ({ paths: [], token: null }), write: async () => {}, clear: async () => {} }, async () => {})
  const events: CanvasActivity[] = [], changed: string[][] = [], settled: (true | undefined)[] = []
  const handlers = new Map<string, (...args: any[]) => unknown>()
  // Stands in for an open window that shows saved places and lines up the rest.
  const answer = async (id: string, request: any) => {
    if (!window || !handlers.get('canvas:answer')!({}, id, 'taken')) return
    const { path } = request
    if (request.kind === 'state') return handlers.get('canvas:answer')!({}, id, 'done', { viewing: root, selected: [join(root, 'a.png')], surface: 'canvas' })
    if (request.kind === 'picture') return handlers.get('canvas:answer')!({}, id, 'done', { data: 'cGljdHVyZQ==', width: 100, height: 80, shown: [{ path: join(root, 'a.png'), x: 1, y: 2, w: 3, h: 4 }] })
    const { document, revision } = await readProjectLayout(path), entries = await listDir(path)
    const view: DirectoryLayout = { ...emptyLayout(), ...document, items: {} }
    entries.forEach((e, i) => { view.items[e.name] = { ...(document?.items[e.name] ?? box(i * 120, 60)), id: e.id } })
    handlers.get('canvas:answer')!({}, id, 'done', { path, revision, view, root: path === root, frame: { x: 0, y: 0, w: 1000, h: 700 },
      items: entries.map(e => { const p = view.items[e.name]; return { name: e.name, kind: e.kind, type: e.fileType, mtime: e.mtime, x: p.x, y: p.y, w: p.width, h: p.height } }) } satisfies CanvasFolder)
  }
  const canvas = new CanvasService({
    root: () => root,
    broadcast: (channel, ...args) => {
      if (channel === 'canvas:request') void answer(args[0] as string, args[1])
      if (channel === 'canvas:activity') events.push(args[0] as CanvasActivity)
      if (channel === 'fs:changed') { changed.push((args[0] as { paths: string[] }).paths); settled.push((args[0] as { settled?: true }).settled) }
    },
    files: { list: listDir, mkdir: (d, n) => files.createFolder(d, n), move: (p, d, n) => files.move(p, d, n), rename: (p, n) => files.rename(p, n), rmdirEmpty: p => files.removeEmptyFolder(p) },
  })
  canvas.register({ handle: (channel, handler) => { handlers.set(channel, handler) } })
  const session = (id: string) => ({ id, title: '对话 ' + id, provider: 'claude', cwd: root, projectRoot: root, status: 'running', messages: [] }) as unknown as AgentSession
  const sessions = [session('one'), session('two')]
  const rows: { title?: string; state?: string; text: string; image?: string }[] = []
  const tools = canvasTools(canvas, () => sessions)
  const agent = async (index: number) => {
    await tools.context(sessions[index], new AbortController().signal)
    const set = tools.tools({ session: sessions[index], signal: new AbortController().signal, report: (_, row) => { rows.push(row) } })
    const run = (name: string) => async (args: unknown) => { const { text, ...rest } = await set[name].call(args); return { ...rest, ...JSON.parse(text) } }
    return { look: run('canvas_look'), edit: run('canvas_edit'), forget: () => { (canvas as any).seen.set(sessions[index].id, { root, seq: 0 }) } }
  }
  const items = async (dir = root) => (await readProjectLayout(dir)).document?.items ?? {}
  const names = async (dir = root) => (await fs.readdir(dir)).filter(n => !n.startsWith('.')).sort()
  return { root, canvas, agent, events, changed, settled, rows, items, names, tools, sessions, handlers }
}

test('an agent sees the canvas, its picture and what the user selected', async t => {
  const { agent, tools, sessions, rows, events } = await project(t)
  const one = await agent(0), seen = await one.look({ path: '.' })
  assert.equal(seen.success, true)
  assert.deepEqual(seen.items.map((i: any) => i.name).sort(), ['a.png', 'b.png', 'c.png', '说明.md'])
  assert.deepEqual(seen.items[1].box, [120, 60, 100, 70])
  assert.deepEqual(seen.user.selected, ['a.png'])
  assert.deepEqual(seen.picture.pixels, [['a.png', 1, 2, 3, 4]])
  assert.equal(seen.image, 'cGljdHVyZQ==')
  // How to use the canvas is told on first use. A conversation that never needs it carries one short paragraph.
  assert.ok(seen.guide.length)
  assert.equal((await one.look({ path: '.' })).guide, undefined)
  assert.ok(CANVAS_INSTRUCTIONS.length < 200)
  assert.deepEqual(seen.otherAgents, [{ name: '对话 two', folder: '.' }])
  assert.equal(rows.at(-1)!.image, 'cGljdHVyZQ==')
  assert.equal(events.at(-1)!.actor.id, 'one')
  assert.match(await tools.context(sessions[0], new AbortController().signal), /"selected":\["a\.png"\]/)
  for (const path of ['..', '.canvas', '/etc', 'a.png']) assert.equal((await one.look({ path })).success, false, path)
})

test('agents edit one folder in turn, keep the user\'s drag, and hear about each other', async t => {
  const { root, canvas, agent, items, events, changed } = await project(t)
  const [one, two] = [await agent(0), await agent(1)]
  const [first, second] = await Promise.all([
    one.edit({ steps: [{ action: 'place', items: ['a.png'], x: 500, y: 400 }] }),
    two.edit({ steps: [{ action: 'place', items: ['b.png'], x: 0, y: 600 }] }),
  ])
  assert.ok(first.success && second.success)
  assert.deepEqual([(await items())['a.png'].x, (await items())['b.png'].y], [500, 600])
  // Either may come first. Whoever comes second hears about the other.
  const told = [first, second].map((r) => r.changedByOthers?.[0].by)
  assert.equal(told.filter(Boolean).length, 1)
  assert.match(told[0] ?? told[1], told[0] ? /two/ : /one/)
  assert.ok(changed.some(p => p.includes(root)))
  assert.ok(events.find(e => e.state === 'done')!.batch)

  // The user started this drag before either agent saved. Only the dragged file is theirs.
  const start = layout({ 'a.png': box(0, 60), 'b.png': box(120, 60), 'c.png': box(240, 60), '说明.md': box(360, 60) })
  const drag = { ...start, items: { ...start.items, 'c.png': box(900, 900) } }
  const saved = await canvas.save([{ path: root, expectedRevision: null, document: drag, patch: diffLayout(start, drag) }])
  assert.ok(saved.ok)
  const now = await items()
  assert.deepEqual([now['a.png'].x, now['b.png'].y, now['c.png'].x], [500, 600, 900])
  // Without saying what it touched, an outdated save is still refused.
  assert.equal((await canvas.save([{ path: root, expectedRevision: null, document: drag }])).ok, false)

  assert.deepEqual((await two.edit({ steps: [{ action: 'place', items: ['b.png'], x: 505, y: 405 }] })).nowOverlapping, [['a.png', 'b.png']])

  // An agent's plan from before that drag must not undo it.
  const late = await one.edit({ steps: [{ action: 'place', items: ['c.png'], x: 1, y: 1 }] })
  assert.match(late.error, /用户.*同一处/)
  assert.equal((await items())['c.png'].x, 900)
  assert.ok((await one.edit({ steps: [{ action: 'place', items: ['c.png'], x: 1, y: 60 }] })).success, 'after hearing about it, it may')
})

test('grouping, moving and renaming change files, keep places and are taken back together', async t => {
  const { root, canvas, agent, items, names, events } = await project(t)
  const one = await agent(0)
  assert.ok((await one.edit({ steps: [{ action: 'place', items: ['b.png'], x: 300, y: 300 }] })).success)
  const before = await items()
  const result = await one.edit({ steps: [
    { action: 'group', items: ['a.png', 'b.png'], name: '人物' },
    { action: 'move', items: ['c.png'], to: '场景/夜' },
  ] })
  assert.equal(result.success, false, 'only one new folder at a time')
  assert.deepEqual([result.failedStep, result.done.length], [2, 1])
  assert.ok((await one.edit({ steps: [{ action: 'undo' }] })).success)
  assert.deepEqual(await names(), ['a.png', 'b.png', 'c.png', '说明.md'])
  assert.deepEqual([(await items())['b.png'].x, (await items())['b.png'].y], [before['b.png'].x, before['b.png'].y])

  const all = await one.edit({ steps: [
    { action: 'group', items: ['a.png', 'b.png'], name: '人物' },
    { action: 'arrange', path: '人物' },
    { action: 'move', items: ['c.png'], to: '场景' },
    { action: 'rename', path: '说明.md', name: '读我.md' },
    { action: 'arrange', path: '.', clusters: [['读我.md'], ['人物', '场景']] },
  ] })
  assert.equal(all.success, true, JSON.stringify(all))
  assert.deepEqual(await names(), ['人物', '场景', '读我.md'])
  assert.deepEqual(await names(join(root, '人物')), ['a.png', 'b.png'])
  assert.ok((await items())['读我.md'].y < (await items())['人物'].y)
  // The window offers the same undo.
  const batch = events.filter(e => e.batch).at(-1)!.batch!
  await canvas.undo(batch, { kind: 'user', id: 'user', name: '用户' })
  assert.equal(events.at(-1)!.undone, batch)
  assert.deepEqual(await names(), ['a.png', 'b.png', 'c.png', '说明.md'])
  const after = await items()
  for (const name of Object.keys(before)) assert.deepEqual([after[name]?.x, after[name]?.y], [before[name].x, before[name].y], name)
  await assert.rejects(canvas.undo(batch, { kind: 'user', id: 'user', name: '用户' }), /已经撤销/)
})

test('in a large folder a late plan is refused for every file, and the canvas hears when files are settled', async t => {
  const { root, agent, events, settled } = await project(t)
  for (let i = 0; i < 230; i++) await fs.writeFile(join(root, `图${String(i).padStart(3, '0')}.png`), '')
  const [one, two] = [await agent(0), await agent(1)]
  assert.ok((await two.edit({ steps: [{ action: 'arrange', path: '.' }] })).success)
  for (const name of ['图000.png', '图229.png']) {
    const late = await one.edit({ steps: [{ action: 'place', items: [name], x: 1, y: 1 }] })
    assert.match(late.error ?? '', /two.*同一处/, name)
    // The refusal counted as news, so ask as an agent that has not heard of it.
    one.forget()
  }
  events.length = settled.length = 0
  assert.ok((await two.edit({ steps: [{ action: 'group', items: ['图000.png', '图001.png'], name: '组' }] })).success)
  assert.equal(events[0].files, true)
  assert.equal(settled.at(-1), true)
  // Also when it goes wrong, or the canvas would keep waiting.
  settled.length = 0
  assert.equal((await two.edit({ steps: [{ action: 'move', items: ['没有.png'], to: '组' }] })).success, false)
  assert.equal(settled.at(-1), true)
})

test('one agent cannot take back the work of another', async t => {
  const { canvas, agent, events } = await project(t)
  assert.ok((await (await agent(0)).edit({ steps: [{ action: 'arrange', path: '.' }] })).success)
  assert.match((await (await agent(1)).edit({ steps: [{ action: 'undo' }] })).error, /没有可以撤销/)
  await assert.rejects(canvas.undo(events.at(-2)?.batch ?? events.at(-1)!.batch!, { kind: 'agent', id: 'two', name: '' }), /不能再撤销/)
})

test('without a window an agent still tidies up, but does not guess where things are', async t => {
  const { agent, items } = await project(t, false)
  const one = await agent(0)
  assert.match((await one.edit({ steps: [{ action: 'place', items: ['a.png'], x: 1, y: 1 }] })).error, /画布没有打开/)
  assert.ok((await one.edit({ steps: [{ action: 'arrange', path: '.' }] })).success)
  assert.equal(Object.keys(await items()).length, 4)
  const seen = await one.look({ path: '.' })
  assert.match(seen.picture, /画布没有打开/)
  assert.ok((await one.edit({ steps: [{ action: 'place', items: ['a.png'], x: 700, y: 300 }] })).success, 'all places are saved now')
})

test('the log survives a restart, a torn line and stays bounded', async t => {
  const { root, canvas, agent } = await project(t)
  await (await agent(0)).edit({ steps: [{ action: 'arrange', path: '.' }] })
  await canvas.note('move', [join(root, 'a.png')], '移动')
  await canvas.flush()
  const file = join(root, '.canvas/ops/log.jsonl')
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), new RegExp(root), 'no path of this computer')
  await fs.appendFile(file, '{"seq":')
  const log = await CanvasLog.open(root)
  assert.deepEqual([log.seq, log.ops[0].actor.id, log.ops[1].paths], [2, 'one', ['a.png']])
  for (let i = 0; i < 1300; i++) log.add({ actor: { kind: 'user', id: 'user', name: '用户' }, batch: String(i), type: 'layout', paths: ['a.png'], text: '调整' })
  await log.flush()
  assert.ok((await fs.readFile(file, 'utf8')).split('\n').length < 1300)
  assert.equal((await CanvasLog.open(root)).seq, 1302)
})

test('an agent carries items one by one, or together when they keep their arrangement', () => {
  const motion = new AgentMotion<{ id: string }>(), nodes = ['a', 'b', 'c'].map(id => ({ id }))
  const rect = (x: number, y: number, w = 100, h = 50) => ({ x, y, w, h })
  motion.start('one', nodes.map((node, i) => ({ node, from: rect(i * 5, 0), to: rect(400 - i * 200, 300, 200, 100) })), 1000, 1)
  assert.deepEqual(motion.at(nodes[0], 1000), rect(0, 0), 'nothing moves before the cursor is there')
  assert.equal(motion.held('one', 1010)!.node.id, 'c', 'reading order at the destination')
  assert.equal(motion.held('two', 1010), undefined)
  const order: string[] = []
  let last = 0
  for (let time = 1000; time < 4000; time += 16) {
    const held = motion.held('one', time)
    if (held && order.at(-1) !== held.node.id) order.push(held.node.id)
    const at = motion.at(nodes[2], time)
    if (at) { assert.ok(at.y >= last && at.y - last < 30, 'no jumps'); assert.ok(Math.abs(at.w / at.h - 2) < 1e-9, 'keeps its shape'); last = at.y }
  }
  assert.deepEqual(order, ['c', 'b', 'a'])
  assert.equal(motion.active(4000), false)

  motion.start('one', nodes.slice(0, 2).map((node, i) => ({ node, from: rect(i * 150, 0), to: rect(500 + i * 150, 80) })), 5000, 1)
  const [a, b] = nodes.map(n => motion.at(n, 5600))
  assert.ok(a!.x > 0 && Math.abs(b!.x - a!.x - 150) < 1e-9, 'side by side all the way')
  motion.clear()
  // Only sizing something is done at its corner, and a second change goes on from where it is.
  motion.start('one', [{ node: nodes[0], from: rect(0, 0), to: rect(0, 0, 200, 100) }], 9000, 1)
  assert.equal(motion.held('one', 9500)!.corner, true)
  const middle = motion.at(nodes[0], 9600)!
  assert.ok(middle.w > 100 && middle.w < 200)
  motion.start('one', [{ node: nodes[0], from: rect(0, 0, 200, 100), to: rect(0, 0, 50, 25) }], 9600, 1)
  assert.deepEqual(motion.at(nodes[0], 9600), middle)
})

test('cursors tell conversations apart and follow the file an agent works on', () => {
  const taken: string[] = []
  for (let i = 0; i < 8; i++) taken.push(cursorColor('session-' + i, taken))
  assert.equal(new Set(taken).size, 8)
  assert.equal(cursorColor('x', []), cursorColor('x', []))
  const step = (id: string, kind: any, targets: string[], state = 'completed') => ({ id, role: 'tool', text: '', at: 0, state, step: { kind, targets } }) as any
  const messages = [{ id: 'u', role: 'user', text: '', at: 0 } as any, step('1', 'read', ['/p/a.md']), step('2', 'edit', ['src/b.ts'], 'running'), step('3', 'web', ['https://x'])]
  assert.deepEqual(workingFile({ cwd: '/p', messages }), { step: '2', paths: ['/p/src/b.ts'], text: '修改', state: 'running', began: 0, at: 0 })
  assert.deepEqual(workingFile({ cwd: '/p', messages: [step('4', 'list', ['.'])] })!.paths, ['/p'])
  assert.equal(workingFile({ cwd: '/p', messages: messages.slice(0, 1) }), undefined)
})

test('a cursor is there while something is done, not while its conversation thinks or waits', () => {
  const now = () => useCursors.getState().cursors.filter(c => !c.leaving).map(c => [c.id, c.text, c.paths, c.busy])
  const step = (id: string, path: string, state: string, at = Date.now()) => ({ id, role: 'tool', text: '', at, state, step: { kind: 'edit', targets: [path] } }) as any
  const session = { id: 's', title: '甲', cwd: '/p', projectRoot: '/p', status: 'running' } as any, shown = new Map<string, string>()
  const follow = (messages: any[], status = 'running') => followSessions('/p', [{ ...session, status, messages }], shown)
  // What was done before the project was opened is not played again.
  follow([step('0', 'old.md', 'completed', Date.now() - 60_000)])
  assert.deepEqual(now(), [])
  follow([step('1', 'a.md', 'running')])
  assert.deepEqual(now(), [['s', '修改', ['/p/a.md'], true]])
  const [{ color }] = useCursors.getState().cursors
  // It was not there before. That stays so when the step ends.
  renameWork('s', '新建')
  follow([step('1', 'a.md', 'completed')])
  assert.deepEqual(now(), [['s', '新建', ['/p/a.md'], false]], 'from here it rests, then goes')
  removeCursor('s')
  follow([step('1', 'a.md', 'completed'), { id: 'x', role: 'tool', text: '', at: 0, state: 'running', step: { kind: 'command' } }])
  follow([step('1', 'a.md', 'completed')], 'waiting')
  assert.deepEqual(now(), [], 'a command, a thought or a question brings nothing back')
  follow([step('1', 'a.md', 'completed'), step('2', 'b.md', 'running')])
  assert.deepEqual([now()[0][2], useCursors.getState().cursors[0].color], [['/p/b.md'], color], 'the next step does, in the same colour')

  // canvas_look and canvas_edit go the same way.
  const act = (state: 'working' | 'done' | 'failed', paths: string[], text: string) => showActivity({ root: '/p', actor: { kind: 'agent', id: 's', name: '甲' }, state, paths, text })
  act('working', ['/p/c'], '整理布局'); act('done', ['/p/c/1.png'], '整理了「c」的布局')
  assert.deepEqual(now(), [['s', '整理布局', ['/p/c/1.png'], false]])
  act('working', ['/p/d'], '摆放'); act('failed', [], '出错')
  assert.deepEqual(now(), [], 'nothing was done, nothing to look at')
  follow([], 'completed'); useCursors.setState({ cursors: [] })

  // What the user adds on the way does not hide that the step ends.
  const added = { id: 'u', role: 'user', text: '', at: 0, steering: true }
  follow([step('5', 'e.md', 'running'), added]); follow([step('5', 'e.md', 'completed'), added])
  assert.deepEqual(now(), [['s', '修改', ['/p/e.md'], false]])
  // One that needs the user's word is not under way, and comes back once it is.
  follow([step('6', 'f.md', 'running')]); follow([step('6', 'f.md', 'running')], 'waiting')
  assert.equal(now()[0][3], false, 'it rests, then goes')
  removeCursor('s'); follow([step('6', 'f.md', 'running')])
  assert.deepEqual(now(), [['s', '修改', ['/p/f.md'], true]])
  follow([step('6', 'f.md', 'failed')])
  assert.deepEqual(now(), [], 'a step that failed changed nothing')
  // Only the step that made a file says it is new.
  follow([step('7', 'g.md', 'running')]); renameWork('s', '新建'); follow([step('7', 'g.md', 'completed')])
  follow([step('7', 'g.md', 'completed'), { ...step('8', 'g.md', 'running'), step: { kind: 'read', targets: ['g.md'] } }])
  assert.equal(now()[0][1], '读取')
  // Two at once: the cursor stays with the one that is still going on.
  follow([step('9', 'h.md', 'running'), step('10', 'i.md', 'completed')])
  assert.deepEqual(now()[0].slice(2), [['/p/h.md'], true])
  follow([step('11', 'j.md', 'running', Date.now() - 120_000), step('12', 'k.md', 'completed')])
  assert.deepEqual(now()[0].slice(2), [['/p/k.md'], false], 'not with one whose end was never heard of')
  // The canvas tools do not end what the agent does by itself in the meantime.
  act('working', ['/p/c'], '查看'); follow([step('13', 'l.md', 'running', Date.now() + 5)]); act('done', ['/p/c'], '查看')
  assert.deepEqual(now(), [['s', '修改', ['/p/l.md'], true]])

  // The end of an earlier step is told late, and does not call the cursor back.
  act('working', ['/p/m.md'], '重命名'); follow([step('14', 'm.md', 'completed', Date.now() - 300)])
  assert.deepEqual(now(), [['s', '重命名', ['/p/m.md'], true]])

  act('working', ['/p/e'], '摆放'); follow([], 'completed')
  assert.deepEqual(now(), [['s', '摆放', ['/p/e'], false]], 'its last step rests as well')
  useCursors.setState({ cursors: [] })

  // Colours are free again when a conversation ends, also while another project is open.
  const others = Array.from({ length: 8 }, (_, i) => ({ ...session, id: 'old' + i, projectRoot: '/old', messages: [step('1', 'a.md', 'running')] }))
  followSessions('/old', others, new Map())
  useCursors.setState({ cursors: [] })
  followSessions('/p', [...others.map(o => ({ ...o, status: 'completed' })), ...Array.from({ length: 8 }, (_, i) => ({ ...session, id: 'new' + i, messages: [step('1', i + '.md', 'running')] }))], new Map())
  assert.equal(new Set(useCursors.getState().cursors.map(c => c.color)).size, 8)
  followSessions('/p', [], new Map()); useCursors.setState({ cursors: [] })
})
