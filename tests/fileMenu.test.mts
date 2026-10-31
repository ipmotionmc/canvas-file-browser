import test from 'node:test'
import assert from 'node:assert/strict'
import { fileMenu } from '../src/renderer/src/ui/fileMenu.ts'
import type { Entry, MenuItem } from '../src/core/types.ts'

const dir: Entry = { id: 'dir', name: '素材', path: '/project/素材', kind: 'dir', size: 0, mtime: 0 }
const file: Entry = { ...dir, id: 'file', name: '照片.png', path: '/project/素材/照片.png', kind: 'file', fileType: 'image' }
const actions = (items: MenuItem[]): Exclude<MenuItem, { type: 'separator' }>[] => items.flatMap(item => 'type' in item ? [] : [item, ...actions(item.submenu ?? [])])

test('file, folder, root and virtual-group menus expose the right destination and enabled actions', () => {
  for (const target of [file, dir, null]) for (const isRoot of [false, true]) {
    const items = actions(fileMenu({ x: 0, y: 0, target, dir, isRoot }, { count: 0, mode: 'copy' }, true, true))
    assert.equal(items.find(i => i.id === 'paste')?.enabled, false)
    assert.ok(items.find(i => i.id === 'new:csv'))
    assert.ok(items.find(i => i.id === 'new:empty'))
    assert.equal(!!items.find(i => i.id === 'trash'), !!target && !isRoot)
    assert.equal(!!items.find(i => i.id === 'copy-files'), !!target && !isRoot)
    assert.equal(!!items.find(i => i.id === 'layout'), target?.kind !== 'file')
  }
  const cut = actions(fileMenu({ x: 0, y: 0, target: dir, dir, isRoot: false }, { count: 2, mode: 'cut' }, false, true))
  assert.equal(cut.find(i => i.id === 'paste')?.label, '移动到「素材」')
  assert.equal(cut.find(i => i.id === 'paste')?.enabled, true)
  assert.equal(cut.find(i => i.id === 'layout')?.enabled, false)
})
