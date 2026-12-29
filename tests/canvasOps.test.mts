import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arrangeFolder, blocksOf, overlapping, placeItems, withLayout, type CanvasFolder } from '../src/core/canvasArrange.ts'
import { fitNote } from '../src/core/canvasNotes.ts'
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
import { cursorColor, followSessions, useCursors, workingFile } from '../src/renderer/src/agentCanvas/cursors.ts'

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
    const f = folder(count, { root }), next = arrangeFolder(f, blocksOf(f, []), columns), now = shown(f, next)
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
  const f = folder(8), clusters = blocksOf(f, [{ items: ['图 7.png', '图 2.png'] }, { items: ['图 5.png'] }])
  assert.deepEqual(clusters.map(c => c.items.length), [2, 1, 1, 4])
  const now = new Map(shown(f, arrangeFolder(f, clusters)).map(i => [i.name, i]))
  assert.ok(now.get('图 7.png')!.x < now.get('图 2.png')!.x)
  assert.ok(now.get('图 5.png')!.y > now.get('图 7.png')!.y + now.get('图 7.png')!.h)
  assert.throws(() => blocksOf(f, [{ items: ['没有.png'] }]), /不在这个文件夹里/)
  assert.throws(() => blocksOf(f, [{ items: ['图 1.png'] }, { items: ['图 1.png'] }]), /重复/)
  assert.deepEqual(blocksOf(f, [], 'time')[1].items.map(i => i.name)[0], '图 7.png')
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
  t.after(() => fs.rm(root, { recursive: true, force: true }))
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
  assert.match(second.changedByOthers[0].by, /one/)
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

test('agents write titles and remarks, hear about the user\'s, and take back only their own', async t => {
  const { root, canvas, agent, items, names, events } = await project(t)
  const [one, two] = [await agent(0), await agent(1)], notes = async () => Object.entries((await readProjectLayout(root)).document?.notes ?? {})
  const sorted = await one.edit({ steps: [{ action: 'arrange', path: '.', clusters: [['a.png', 'b.png'], ['c.png']], titles: ['人物', '场景'] }] })
  assert.ok(sorted.success, JSON.stringify(sorted))
  assert.deepEqual((await notes()).map(([, n]) => n.text), ['人物', '场景'])
  assert.deepEqual(await names(), ['a.png', 'b.png', 'c.png', '说明.md'], 'no file moves')
  const seen = await one.look({ path: '.' })
  assert.deepEqual(seen.notes.map((n: any) => [n.kind, n.text, n.inside]), [['section', '人物', ['a.png', 'b.png']], ['section', '场景', ['c.png']]])

  const said = await one.edit({ steps: [{ action: 'text', text: '灯塔太亮', beside: 'c.png', side: 'below', color: 'yellow' }, { action: 'section', items: ['说明.md'], text: '资料' }] })
  assert.ok(said.success, JSON.stringify(said))
  assert.match(said.done[0], /添加了文字「灯塔太亮」/)
  assert.equal(events.at(-1)!.files, undefined)

  // The user writes something. An agent that has not seen it does not lay the folder out over it.
  const before = (await readProjectLayout(root)), mine = { ...before.document!, notes: { ...before.document!.notes, mine: fitNote({ kind: 'text', text: '先别动这几张', x: 9, y: 900, width: 1, height: 1, size: 16, auto: true }) } }
  assert.ok((await canvas.save([{ path: root, expectedRevision: before.revision, document: mine, patch: diffLayout(before.document, mine) }])).ok)
  const late = await one.edit({ steps: [{ action: 'arrange', path: '.' }] })
  assert.match(late.error, /用户.*写了「先别动这几张」/)
  assert.ok((await one.look({ path: '.' })).notes.some((n: any) => n.text === '先别动这几张'))

  const people = '#' + (await notes()).find(([, n]) => n.text === '人物')![0], place = (await items())['a.png'].x
  assert.ok((await one.edit({ steps: [{ action: 'place', notes: [people], x: 2000 }] })).success)
  assert.match((await two.edit({ steps: [{ action: 'section', note: people, color: 'red' }] })).error, /one.*同一处/)
  assert.ok((await items())['a.png'].x > place + 1000, 'the pictures come along')
  assert.ok((await one.edit({ steps: [{ action: 'undo' }] })).success)
  assert.equal((await items())['a.png'].x, place)
  assert.ok((await one.edit({ steps: [{ action: 'undo' }] })).success)
  assert.deepEqual((await notes()).map(([, n]) => n.text), ['人物', '场景', '先别动这几张'])

  for (const [step, message] of [[{ action: 'erase', notes: ['mine'] }, /不是标注的 id/], [{ action: 'erase', notes: ['#gone'] }, /没有标注/], [{ action: 'text', path: '..', text: 'x' }, /不在当前工作目录/],
    [{ action: 'arrange', path: '.', clusters: [['a.png']], titles: ['一', '二'] }, /一一对应/], [{ action: 'place', x: 1 }, /items 或 notes/]] as const)
    assert.match((await one.edit({ steps: [step] })).error, message)
  assert.ok((await one.edit({ steps: [{ action: 'erase', notes: ['#mine'] }] })).success)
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
  assert.deepEqual(workingFile({ cwd: '/p', messages }), { key: '2:1', paths: ['/p/src/b.ts'], text: '修改' })
  assert.equal(workingFile({ cwd: '/p', messages: messages.slice(0, 1) }), undefined)
  // One that stops for the user says so and stays where it is.
  const session = { id: 's', title: '甲', cwd: '/p', projectRoot: '/p', status: 'running', messages } as any, shown = new Map()
  followSessions('/p', [session], shown)
  followSessions('/p', [{ ...session, status: 'waiting' }], shown)
  assert.deepEqual(useCursors.getState().cursors.map(c => [c.name, c.text, c.paths]), [['甲', '等待你确认', ['/p/src/b.ts']]])
})
