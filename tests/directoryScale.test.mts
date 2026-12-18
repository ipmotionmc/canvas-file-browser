import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Entry } from '../src/core/types.ts'
import { indexFiles, mergeListing, changeLimit } from '../src/core/directoryUpdates.ts'
import { listUpdates } from '../src/main/localSource.ts'
import { directoryWindow, directoryKeyIndex, rememberDirectory, type DirectoryPosition } from '../src/renderer/src/workbench/directoryWindow.ts'
import { uniformGrid, HEAD, INNER_H, GAP, PAD, INNER_W, W0, H0 } from '../src/renderer/src/canvas/layout.ts'

test('uniform packing preserves first-fit geometry without searching previously occupied slots', () => {
  for (const n of [0, 1, 2, 19, 33, 100, 200, 250, 500, 50_000]) {
    const layout = uniformGrid(n)
    assert.equal(layout.cells.length, n)
    for (let cols = 1; cols < layout.cols; cols++) {
      const rows = Math.ceil(n / cols)
      const h = (INNER_W - GAP * (cols - 1)) / cols * H0 / W0
      assert.ok(rows * h + (rows - 1) * GAP > INNER_H)
    }
    const last = layout.cells.at(-1)
    if (!last) continue
    assert.equal(last.y, HEAD + (layout.rows - 1) * (layout.cellH + GAP))
    assert.equal(last.x, PAD + ((n - 1) % layout.cols) * (layout.cell + GAP))
    assert.ok(last.w > 0 && last.h > 0)
  }
})

test('large directory views keep a bounded window and a stable scrollbar from first to last row', () => {
  for (const mode of ['list', 'grid', 'gallery'] as const) {
    for (const width of [240, 736, 1450]) {
      const count = 50_003
      const gap = mode === 'list' ? 0 : 8
      for (const top of [0, 1_900, 150_001, 50_000_000]) {
        const w = directoryWindow(mode, count, width, 850, top)
        assert.ok(w.end - w.start < 160)
        assert.equal(w.start % w.columns, 0)
        if (!top) assert.equal(w.start, 0)
        if (top > 2e7) assert.equal(w.end, count)
        const rows = Math.ceil((w.end - w.start) / w.columns)
        const actual = w.before + w.after + (w.before ? gap : 0) + (w.after ? gap : 0) + rows * (w.row + gap) - gap
        assert.equal(actual, Math.ceil(count / w.columns) * (w.row + gap) - gap)
      }
    }
  }
})

test('incremental listings use real membership and fall back on incomplete notifications and projections', () => {
  const entries: Entry[] = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i), path: '/m/' + i, name: String(i), size: 1, kind: 'file', mtime: 1,
  }))
  const prior = indexFiles(entries)!
  const edit = { ...entries[5], size: 9 }
  const fresh = { ...entries[0], name: 'new', path: '/m/new' }
  const names = ['new', ...entries.slice(1).map(e => e.name)]
  const merged = mergeListing(prior, { names, changed: [edit, fresh] })!
  assert.equal(merged[0], fresh)
  assert.equal(merged[1], entries[1])
  assert.equal(merged[5].size, 9)
  assert.equal(prior.get('5')?.size, 1)
  assert.equal(mergeListing(prior, { names, changed: [edit] }), undefined)
  assert.equal(indexFiles([...entries, entries[1]]), undefined)
  assert.equal(indexFiles([...entries, { ...fresh, id: 'file', name: 'draft.seed.json' }]), undefined)
  assert.equal(indexFiles([...entries, { ...fresh, id: 'dir', kind: 'dir' }]), undefined)
})

test('member hints cannot read outside the listing and only matching files are restatted', async t => {
  const base = await fs.mkdtemp(join(tmpdir(), 'canvas-member-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const dir = join(base, 'files')
  await fs.mkdir(dir)
  for (const name of ['a10', 'a2', '.secret', '../outside']) await fs.writeFile(join(dir, name), 'sample')
  const result = await listUpdates(dir, ['a2', '../outside', '.secret', 'missing'])
  assert.deepEqual(result?.names, ['a2', 'a10'])
  assert.deepEqual(result?.changed.map(e => e.name), ['a2'])
  assert.equal(await listUpdates(dir, Array(changeLimit + 1).fill('a2')), null)
  await fs.mkdir(join(dir, 'subdir'))
  assert.equal(await listUpdates(dir, ['subdir']), null)
})

test('bulk imports pack beneath saved artwork and keep the original frame after a rename', async () => {
  const { applyDirectoryLayout, frameBox } = await import('../src/renderer/src/canvas/spatialLayout.ts')
  const { emptyLayout } = await import('../src/core/directoryLayout.ts')
  const entries = Array.from({ length: 10_000 }, (_, i) => ({
    kind: 'file' as const, name: 'file' + i, entry: { id: String(i) },
    pos: { x: 0, y: 0 }, width: 1000, height: 700, s: 1, parent: null,
  }))
  const layout = emptyLayout()
  layout.items.original = { x: -100, y: 25, width: 200, height: 140, id: '0' }
  applyDirectoryLayout(entries, uniformGrid(entries.length), layout)
  assert.deepEqual(entries[0].pos, { x: -100, y: 25 })
  const boxes = entries.slice(1).map(frameBox)
  assert.ok(boxes[0].y >= 165 + PAD)
  for (let i = 1; i < boxes.length; i++) {
    const a = boxes[i - 1], b = boxes[i]
    assert.ok(a.x + a.width <= b.x || a.y + a.height <= b.y)
    assert.ok(Math.abs(b.width - 200) < 1e-6)
  }
  assert.ok(boxes.at(-1)!.y < 20_000)
})

test('directory keys follow the rendered columns, including a partial final row', () => {
  assert.equal(directoryKeyIndex('ArrowDown', 5, 4, 17), 9)
  assert.equal(directoryKeyIndex('ArrowDown', 15, 4, 17), 16)
  assert.equal(directoryKeyIndex('ArrowUp', 0, 4, 17), 0)
  assert.equal(directoryKeyIndex('ArrowDown', -1, 1, 17), 0)
  assert.equal(directoryKeyIndex('End', 2, 1, 0), null)
  assert.equal(directoryKeyIndex('End', 2, 1, 50000), 49999)
  assert.equal(directoryKeyIndex('Enter', 2, 1, 50000), null)
})

test('directory positions keep view offsets separate and bound memory to recently visited paths', () => {
  const positions = new Map<string, DirectoryPosition>()
  const recent = rememberDirectory(positions, '/a')
  recent.scroll.list = 2000
  recent.scroll.grid = 460
  recent.selected = '/a/card'
  for (let i = 0; i < 63; i++) rememberDirectory(positions, '/folder/' + i)
  assert.equal(rememberDirectory(positions, '/a'), recent)
  rememberDirectory(positions, '/another')
  assert.equal(positions.size, 64)
  assert.equal(positions.has('/folder/0'), false)
  assert.deepEqual(positions.get('/a'), { scroll: { list: 2000, grid: 460 }, selected: '/a/card' })
})
