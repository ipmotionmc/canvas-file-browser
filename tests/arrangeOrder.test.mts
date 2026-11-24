import test from 'node:test'
import assert from 'node:assert/strict'
import { arrangeGroups } from '../src/renderer/src/canvas/arrangeOrder.ts'
import { arrangeChildren, type SpatialNode } from '../src/renderer/src/canvas/spatialLayout.ts'
import { fileMenu } from '../src/renderer/src/ui/fileMenu.ts'
import type { Entry, FileType, MenuItem } from '../src/core/types.ts'

const item = (name: string, kind: 'file' | 'dir', fileType?: FileType, mtime = 0) => ({ name, kind, entry: { fileType, mtime } })
const names = (groups: { name: string }[][]) => groups.map(g => g.map(i => i.name))

test('arrange by type puts places first, then media, documents, code and the rest, each sorted by name', () => {
  const items = [item('b.md', 'file', 'text'), item('clips', 'dir'), item('10.png', 'file', 'image'), item('2.png', 'file', 'image'),
    item('a.mp4', 'file', 'video'), item('Film.tsx', 'file', 'code'), item('characters', 'dir'), item('song.mp3', 'file', 'audio'), item('表.csv', 'file', 'doc')]
  assert.deepEqual(names(arrangeGroups(items, 'type')), [['characters', 'clips'], ['2.png', '10.png', 'a.mp4'], ['表.csv', 'b.md'], ['Film.tsx'], ['song.mp3']])
})

test('name, date and compact arrange keep a single row group', () => {
  const items = [item('b', 'file', 'text', 1), item('a', 'file', 'text', 3), item('c', 'file', 'text', 2)]
  assert.deepEqual(names(arrangeGroups(items, 'name')), [['a', 'b', 'c']])
  assert.deepEqual(names(arrangeGroups(items, 'date')), [['a', 'c', 'b']])
  assert.deepEqual(names(arrangeGroups(items, 'compact')), [['b', 'a', 'c']])
})

test('each arrange group starts on a new row; sizes and scale never change', () => {
  const parent: SpatialNode = { pos: { x: 0, y: 0 }, s: 1, width: 1000, height: 700, parent: null, children: [] }
  const child = (w: number): SpatialNode => ({ pos: { x: 500, y: 500 }, s: 0.2, width: w, height: 500, parent, children: null })
  const [a, b, c] = [child(1000), child(1000), child(1000)]
  parent.children = [a, b, c]
  arrangeChildren(parent, 56, 18, [[a, b], [c]])
  assert.equal(a.pos.y, b.pos.y, 'same group shares a row while it fits')
  assert.ok(c.pos.y > a.pos.y + 100, 'next group starts a new row')
  assert.equal(c.pos.x, a.pos.x)
  for (const n of [a, b, c]) { assert.equal(n.s, 0.2); assert.equal(n.width, 1000) }
})

test('folder menus open with the folder name and the arrange choices', () => {
  const dir: Entry = { id: 'd', name: 'characters', path: '/p/characters', kind: 'dir', size: 0, mtime: 0, childCount: 6 }
  const flat = (items: MenuItem[]): Exclude<MenuItem, { type: 'separator' }>[] => items.flatMap(i => 'type' in i ? [] : [i, ...flat(i.submenu ?? [])])
  const items = fileMenu({ x: 0, y: 0, target: dir, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, true)
  const first = items[0] as Exclude<MenuItem, { type: 'separator' }>
  assert.equal(first.label, 'characters · 6 项'); assert.equal(first.enabled, false)
  assert.deepEqual(flat(items).filter(i => i.id.startsWith('arrange:')).map(i => i.id), ['arrange:type', 'arrange:name', 'arrange:date', 'arrange:compact'])
  const fileItems = fileMenu({ x: 0, y: 0, target: { ...dir, kind: 'file', name: 'a.png' }, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, true)
  assert.ok(!flat(fileItems).some(i => i.id === 'folder-label' || i.id.startsWith('arrange:')))
})
