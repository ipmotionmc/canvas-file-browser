import test from 'node:test'
import assert from 'node:assert/strict'
import { arrangeFolder, blocksOf, eraseNotes, lostSections, overlapping, placeItems, withLayout, writeSection, writeText, type CanvasFolder } from '../src/core/canvasArrange.ts'
import { enclose, takeNotes } from '../src/core/canvasGroups.ts'
import { fitNote, headOf, inside, leavingWith, noteBox, noteLines, sectionOf, type CanvasNote, type CanvasNotes } from '../src/core/canvasNotes.ts'
import { emptyLayout, parseDirectoryLayout, type DirectoryLayout } from '../src/core/directoryLayout.ts'
import { applyPatch, diffLayout, invertPatch, isPatch } from '../src/core/layoutPatch.ts'
import { liftItem } from '../src/core/canvasGroups.ts'

const text = (over: Partial<CanvasNote> = {}): CanvasNote => fitNote({ kind: 'text', text: '夜景再暗一点', x: 0, y: 0, width: 1, height: 1, size: 10, auto: true, ...over })
const section = (over: Partial<CanvasNote> = {}): CanvasNote => ({ kind: 'section', text: '人物', x: 0, y: 0, width: 300, height: 200, size: 20, color: 'blue', ...over })
const parse = (d: DirectoryLayout) => parseDirectoryLayout(JSON.parse(JSON.stringify(d)))
function folder(count: number, notes?: CanvasNotes, root = true): CanvasFolder {
  const view: DirectoryLayout = { ...emptyLayout(), ...(notes && { notes }) }
  const items = Array.from({ length: count }, (_, i) => {
    const name = `图${i}.png`, w = 100, h = i % 3 ? 56 : 150, x = 20 + i % 6 * 130, y = 60 + Math.floor(i / 6) * 180
    view.items[name] = { x, y, width: w, height: h, scale: .1, id: String(i) }
    return { name, kind: 'file' as const, type: 'image' as const, x, y, w, h, mtime: i }
  })
  return { path: '/p', revision: null, view, items, root, frame: { x: 0, y: 0, w: 1000, h: 700 } }
}
const names = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `图${from + i}.png`)

test('one may write a note while another moves it, and undoing one keeps the other', () => {
  const base: DirectoryLayout = { ...emptyLayout(), notes: { a: text(), b: section() } }
  const moved = { ...base, notes: { ...base.notes, a: { ...base.notes!.a, x: 500 } } }
  const written = { ...base, notes: { ...base.notes, a: { ...base.notes!.a, text: '改好了', color: 'red' } } }
  const patch = diffLayout(base, moved)
  assert.deepEqual(patch.map(p => p.at), [['notes', 'a']])
  assert.ok(isPatch(JSON.parse(JSON.stringify(patch))))
  const both = applyPatch(written, patch).document
  assert.deepEqual([both.notes!.a.x, both.notes!.a.text, both.notes!.a.color], [500, '改好了', 'red'])
  assert.deepEqual(diffLayout(base, { ...base, notes: { ...base.notes, a: { ...base.notes!.a, x: 1e-9 } } }), [])
  // Taking a color away is a change as well.
  const { color: _, ...plain } = both.notes!.a
  assert.equal(applyPatch(both, diffLayout(both, { ...both, notes: { ...both.notes, a: plain as CanvasNote } })).document.notes!.a.color, undefined)
  // The last note leaves no empty list behind, and undo brings it back.
  const one = { ...emptyLayout(), notes: { a: text() } }, gone = diffLayout(one, emptyLayout())
  const without = applyPatch(one, gone).document
  assert.equal('notes' in without, false)
  assert.equal(applyPatch(without, invertPatch(gone), true).document.notes!.a.text, '夜景再暗一点')
  // Somebody removed it: a late move does not bring it back.
  assert.equal(applyPatch(emptyLayout(), patch).skipped, 1)
})

test('a layout with broken notes is refused, one from a newer version is kept', () => {
  assert.ok(parse({ ...emptyLayout(), notes: { a: { ...text(), color: 'teal', later: 1 } } }).notes!.a.later)
  for (const bad of [[], { 'a b': text() }, { a: { ...text(), kind: 'line' } }, { a: { ...text(), text: 1 } }, { a: { ...text(), x: null } }, { a: { ...text(), size: 0 } }, { a: { ...text(), text: 'x'.repeat(2001) } }])
    assert.throws(() => parse({ ...emptyLayout(), notes: bad as never }), /画布文字/)
})

test('lines break the same way everywhere: words stay whole, Chinese breaks anywhere', () => {
  const width = 10 * 11.2
  assert.deepEqual(noteLines({ text: '这一组偏暗需要重新打光', size: 10, width }), ['这一组偏暗需要重新打', '光'])
  assert.ok(noteLines({ text: 'keep the lighthouse blue', size: 10, width }).every(l => 'keep the lighthouse blue'.includes(l) && !/\blight$|^house/.test(l)))
  assert.deepEqual(noteLines({ text: '把视线引向渔船的小人，就是“渔夫的一天很长”。', size: 10, width }), ['把视线引向渔船的小', '人，就是“渔夫的一天', '很长”。'])
  assert.deepEqual(noteLines({ text: '一\n\n二', size: 10, width }), ['一', '', '二'])
  assert.equal(noteLines({ text: 'x'.repeat(100), size: 10, width }).join(''), 'x'.repeat(100))
  assert.ok(text({ text: '长'.repeat(200) }).width <= 220)
  const fixed = fitNote({ ...text({ text: '一二三四五六七八' }), auto: undefined, width: 52 })
  assert.equal(fixed.width, 52)
  assert.equal(noteLines(fixed).length, 2)
})

test('titled clusters become areas that hold their pictures and nothing else', () => {
  for (const count of [6, 18, 48]) for (const root of [true, false]) {
    const f = folder(count, undefined, root), cut = Math.floor(count / 3)
    const blocks = blocksOf(f, [{ items: names(0, cut), title: '人物' }, { items: names(cut, cut * 2), title: '场景' }])
    const next = arrangeFolder(f, blocks), now = withLayout(f, next), areas = Object.entries(next.notes!)
    parse(next)
    assert.deepEqual(areas.map(([, n]) => n.text), ['人物', '场景'])
    assert.notEqual(areas[0][1].color, areas[1][1].color)
    assert.deepEqual(overlapping(now), [])
    assert.deepEqual(overlapping(areas.map(([name, n]) => ({ name, kind: 'file', mtime: 0, ...noteBox(n) }))), [])
    for (const [i, item] of now.entries()) {
      const home = sectionOf(next.notes, item)
      assert.equal(home && next.notes![home].text, i < cut ? '人物' : i < cut * 2 ? '场景' : undefined, `${count}: ${item.name}`)
      for (const [id, n] of areas) if (id === home) {
        assert.ok(item.x >= n.x && item.x + item.w <= n.x + n.width + 1e-6 && item.y >= n.y + headOf(n.size) - 1e-6 && item.y + item.h <= n.y + n.height + 1e-6, 'below the title, inside the frame')
      } else assert.ok(item.x >= n.x + n.width || item.x + item.w <= n.x || item.y >= n.y + n.height || item.y + item.h <= n.y, 'outside of the others')
    }
    for (const [, n] of areas) assert.ok(n.x >= 0 && n.x + n.width <= 1000 + 1e-6)
  }
})

test('arranging again keeps areas, remarks and free text together, whoever made them', () => {
  const start = folder(12)
  const f: CanvasFolder = { ...start, view: arrangeFolder(start, blocksOf(start, [{ items: names(0, 4), title: '人物' }, { items: names(4, 8), title: '场景' }])) }
  f.items = withLayout(start, f.view)
  const on = f.items[2], people = Object.entries(f.view.notes!).find(([, n]) => n.text === '人物')!
  f.view.notes = { ...f.view.notes, remark: text({ x: on.x + 2, y: on.y + 2, size: 6 }), brief: text({ x: people[1].x + 20, y: people[1].y + 2, text: '主角三视图' }), alone: text({ x: 2000, y: 2000, text: '项目备注' }), empty: section({ x: 0, y: 1500, text: '待定', color: 'red' }) }
  // Without a word about areas they stay, with their color.
  for (const keep of [false, true]) {
    const next = arrangeFolder(f, blocksOf(f, []), undefined, keep), now = withLayout(f, next)
    assert.deepEqual(Object.keys(next.notes!).sort(), Object.keys(f.view.notes).sort())
    assert.equal(next.notes!.empty.color, 'red')
    for (const i of [0, 1, 2, 3]) assert.equal(sectionOf(next.notes, now[i]), people[0])
    assert.ok(inside(next.notes![people[0]], noteBox(next.notes!.brief)))
    const remark = noteBox(next.notes!.remark), under = now[2]
    assert.ok(remark.x >= under.x && remark.x < under.x + under.w && remark.y >= under.y && remark.y < under.y + under.h)
    assert.deepEqual(overlapping(now), [])
    if (keep) assert.deepEqual(now.map(i => Math.round(i.w)), f.items.map(i => Math.round(i.w)))
    parse(next)
  }
  // Sorted into something else: the empty shell goes, and that is said. The same title is the same area.
  const other = arrangeFolder(f, blocksOf(f, [{ items: names(0, 6), title: '第一幕' }, { items: names(8, 12), title: '人物' }]))
  assert.equal(other.notes![people[0]].text, '人物')
  assert.deepEqual(lostSections(f.view, other), [])
  assert.deepEqual(lostSections(f.view, arrangeFolder(f, blocksOf(f, [{ items: names(0, 4) , title: '主角' }]))), ['人物'])
})

test('an area takes along what is inside, a picture its remark', () => {
  const f = folder(6), { next, id } = writeSection(f, { text: ' 夜 \n 景 ' }, names(0, 2))
  assert.equal(next.notes![id].text, '夜 景')
  f.view = { ...next, notes: { ...next.notes, r: text({ x: 25, y: 65, size: 4 }) } }
  const moved = placeItems(f, ['#' + id], { x: next.notes![id].x + 1000, width: next.notes![id].width * 2 })
  assert.equal(Math.round(moved.items['图0.png'].width), 200)
  assert.ok(sectionOf(moved.notes, withLayout(f, moved)[1]) === id)
  assert.equal(moved.items['图2.png'], f.view.items['图2.png'])
  assert.ok(Math.abs(moved.notes!.r.size - 8) < 1e-9)
  const single = placeItems(f, ['图0.png'], { x: 600, y: 600 })
  assert.deepEqual([single.notes!.r.x, single.notes!.r.y].map(Math.round), [605, 605])
  assert.equal(single.notes![id].x, f.view.notes![id].x, 'an area does not run after one of its pictures')
  assert.throws(() => placeItems(f, ['#nope'], { x: 1 }), /没有标注/)
})

test('text is written beside things, changed in part and erased', () => {
  const f = folder(3), first = writeText(f, { text: '灯塔要更旧', beside: '图1.png', side: 'below' }), n = first.next.notes![first.id]
  assert.equal(n.x, f.items[1].x)
  assert.ok(n.y > f.items[1].y + f.items[1].h)
  f.view = first.next
  const red = writeText(f, { note: '#' + first.id, color: 'red' }).next.notes![first.id]
  assert.deepEqual([red.text, red.color, red.x, red.width], [n.text, 'red', n.x, n.width])
  // Inside of an area the caption stays inside, unless that would run into something else.
  const g = folder(12), made = writeSection(g, { text: '一' }, ['图0.png', '图1.png'])
  g.view = made.next
  const caption = writeText(g, { text: '主角', beside: '图0.png', side: 'left' })
  assert.ok(inside(caption.next.notes![made.id], noteBox(caption.next.notes![caption.id])))
  assert.ok(caption.next.notes![made.id].x < made.next.notes![made.id].x)
  const blocked = writeText(g, { text: '很长的说明\n'.repeat(6), beside: '图0.png', side: 'below' })
  assert.deepEqual(blocked.next.notes![made.id], made.next.notes![made.id])
  const above = writeText(folder(3), { text: '标题' })
  assert.ok(above.next.notes![above.id].y < 60)
  parse(above.next)
  assert.throws(() => writeText(f, { text: '  ' }), /erase/)
  assert.throws(() => writeSection(f, { note: '#' + first.id, text: 'x' }), /用 text/)
  assert.throws(() => writeSection(f, { text: '空' }), /items/)
  assert.equal(JSON.stringify(eraseNotes(f, ['#' + first.id])).includes('notes'), false)
})

test('a folder made from an area takes its title along, and gives it back in the same place', () => {
  const f = folder(6), { next, id } = writeSection(f, { text: '夜景' }, names(0, 2))
  const view = { ...next, notes: { ...next.notes, r: text({ x: 25, y: 65, size: 4 }), far: text({ x: 900, y: 900 }) } }
  assert.deepEqual(leavingWith(view.notes, [f.items[0]], f.items.slice(1)), ['r'], 'only part of the area leaves')
  const { parent, nested } = enclose(view, [{ name: '图0.png', id: '0', path: '/p/图0.png' }, { name: '图1.png', id: '1', path: '/p/图1.png' }] as never, { name: '夜', id: 'd', path: '/p/夜' } as never, { side: 28, top: 56, bottom: 28 })
  assert.deepEqual(Object.keys(parent.notes!), ['far'])
  assert.deepEqual(Object.keys(nested.notes!).sort(), [id, 'r'].sort())
  const frame = parent.items['夜'], area = nested.notes![id]
  assert.ok(area.x >= 0 && area.y >= 0 && area.x + area.width <= frame.width && area.y + area.height <= frame.height)
  assert.ok(sectionOf(nested.notes, { x: nested.items['图1.png'].x, y: nested.items['图1.png'].y, w: 100, h: 56 }) === id)
  assert.equal(liftItem(frame, nested.items['图0.png']).x, f.items[0].x)
  assert.equal(frame.x + area.x, view.notes[id].x)
  assert.deepEqual(takeNotes({ ...emptyLayout() }, ['x']), [undefined, undefined])
})
