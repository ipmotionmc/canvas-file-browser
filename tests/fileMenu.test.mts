import test from 'node:test'
import assert from 'node:assert/strict'
import { addMenu, fileMenu, fileMenuShortcut } from '../src/renderer/src/ui/fileMenu.ts'
import type { Entry, MenuItem } from '../src/core/types.ts'

const dir: Entry = { id: 'dir', name: '素材', path: '/project/素材', kind: 'dir', size: 0, mtime: 0 }
const file: Entry = { ...dir, id: 'file', name: '照片.png', path: '/project/素材/照片.png', kind: 'file', fileType: 'image' }
const actions = (items: MenuItem[]): Exclude<MenuItem, { type: 'separator' }>[] => items.flatMap(item => 'type' in item ? [] : [item, ...actions(item.submenu ?? [])])

test('menu shortcuts resolve nested actions, exact modifiers and disabled destinations', () => {
  const items = fileMenu({ x: 0, y: 0, target: file, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, true)
  const key = { code: 'KeyN', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }
  assert.equal(fileMenuShortcut(items, key, true), 'new:text')
  assert.equal(fileMenuShortcut(items, { ...key, shiftKey: true }, true), 'mkdir')
  assert.equal(fileMenuShortcut(items, { ...key, code: 'KeyV' }, true), undefined)
  assert.equal(fileMenuShortcut(items, { ...key, code: 'Backspace', metaKey: false }, true), undefined)
  assert.equal(fileMenuShortcut(items, { ...key, code: 'KeyC', altKey: true }, true), 'copy-path')
  assert.equal(fileMenuShortcut(items, { ...key, code: 'KeyC', metaKey: false, ctrlKey: true }, false), 'copy-files')
})

test('file, folder, root and virtual-group menus expose the right destination and enabled actions', () => {
  for (const target of [file, dir, null]) for (const isRoot of [false, true]) {
    const items = actions(fileMenu({ x: 0, y: 0, target, dir, isRoot }, { count: 0, mode: 'copy' }, true, true))
    assert.equal(items.find(i => i.id === 'paste')?.enabled, false)
    assert.ok(items.find(i => i.id === 'new:csv'))
    assert.ok(items.find(i => i.id === 'new:empty'))
    assert.equal(items.some(i => i.id === 'add:image'), target?.kind !== 'file')
    assert.equal(!!items.find(i => i.id === 'trash'), !!target && !isRoot)
    assert.equal(!!items.find(i => i.id === 'copy-files'), !!target && !isRoot)
    assert.equal(!!items.find(i => i.id === 'layout'), target?.kind !== 'file')
  }
  const cut = actions(fileMenu({ x: 0, y: 0, target: dir, dir, isRoot: false }, { count: 2, mode: 'cut' }, false, true))
  assert.equal(cut.find(i => i.id === 'paste')?.label, '移动到「素材」')
  assert.equal(cut.find(i => i.id === 'paste')?.enabled, true)
  assert.equal(cut.find(i => i.id === 'layout')?.enabled, false)
})

test('blank canvas offers the three kinds of node first, then folders and files', () => {
  const items = addMenu([{ id: 'plugin:x', label: '插件' }])
  assert.deepEqual(items.map(i => 'type' in i ? '-' : i.id), ['add:image', 'add:video', 'add:audio', '-', 'mkdir', 'new-file'])
  assert.deepEqual(items.slice(0, 3).map(i => 'label' in i && i.label), ['图片', '视频', '音频'])
  assert.ok(actions(items).some(i => i.id === 'new:csv') && actions(items).some(i => i.id === 'plugin:x'))
  for (const target of [null, dir, file])
    assert.ok(!actions(fileMenu({ x: 0, y: 0, target, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, true)).some(i => /种子/.test(i.label)))
})

test('canvas commands prioritize the target and isolate destructive actions', () => {
  for (const target of [null, dir, file]) {
    const items = fileMenu({ x: 0, y: 0, target, dir, isRoot: false }, { count: 1, mode: 'copy' }, true, true)
    const ids = items.map(item => 'type' in item ? '-' : item.id)
    assert.equal(ids[0], !target ? 'add:image' : target === dir ? 'enter' : 'preview')
    assert.ok(ids.includes('agent-reference'))
    if (target) {
      assert.equal(ids.at(-1), 'trash')
      assert.equal(ids.at(target === dir ? -3 : -2), '-')
      assert.ok(ids.includes('more'))
      assert.ok(!ids.includes('refresh'))
    }
    const all = actions(items).map(item => item.id)
    assert.equal(new Set(all).size, all.length)
    for (const item of items) {
      if (!('type' in item)) assert.ok(!item.submenu?.some(child => 'submenu' in child))
    }
    for (const command of ['details', 'copy-path', 'refresh', 'new:csv', 'paste', 'mkdir']) assert.ok(all.includes(command))
  }
})

test('web canvas omits desktop commands even inside submenus and keeps file downloads', () => {
  for (const target of [null, dir, file]) {
    const items = fileMenu({ x: 0, y: 0, target, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, false, false)
    const all = actions(items)
    assert.equal(all.some(i => ['agent-reference', 'agent-session', 'reveal'].includes(i.id)), false)
    assert.equal(all.find(i => i.id === 'open')?.label, target === file ? '下载文件' : undefined)
    for (const group of [items, ...all.map(i => i.submenu ?? [])]) {
      const dividers = group.map(i => 'type' in i ? '-' : 'x').join('')
      assert.doesNotMatch(dividers, /^-|--|-$/)
    }
  }
})

test('multi-select menu groups only siblings and hides single-file destructive commands', () => {
  const menu = (path: string) => fileMenu({
    x: 1, y: 2, target: file, dir, isRoot: false, selection: [file, { ...file, id: 'other', path }]
  }, { count: 0, mode: 'copy' }, true, true)
  const shortcut = { code: 'KeyG', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }
  const same = menu(dir.path + '/b.png')
  assert.equal(fileMenuShortcut(same, shortcut, true), 'group')
  assert.ok(actions(same).some(a => a.id === 'align-left'))
  assert.ok(!actions(same).some(a => a.id === 'trash'))
  const mixed = menu('/other/b.png')
  assert.equal(fileMenuShortcut(mixed, shortcut, true), undefined)
  assert.deepEqual(actions(mixed).filter(a => a.enabled !== false).map(a => a.id), ['clear-selection'])
})

test('move up keeps the folder intact and is offered separately from dissolve only for nested folders', () => {
  const ids = (target: Entry, canMoveUp: boolean) =>
    actions(fileMenu({ x: 0, y: 0, target, dir, isRoot: false, canMoveUp }, { count: 0, mode: 'copy' }, true, true)).map(a => a.id)
  assert.ok(ids(dir, true).includes('move-up'))
  assert.ok(ids(dir, true).includes('dissolve'))
  assert.ok(!ids(dir, false).includes('move-up'))
  assert.ok(!ids(file, true).includes('move-up'))
})

test('native folder access is directly available for canvas background, folder and file', () => {
  for (const target of [null, dir, file]) for (const mac of [true, false]) {
    const items = fileMenu({ x: 0, y: 0, target, dir, isRoot: !target }, { count: 0, mode: 'copy' }, true, mac)
    const id = target === file ? 'reveal' : 'open'
    const item = items.find(row => 'id' in row && row.id === id)
    assert.ok(item && 'label' in item && item.label.includes(mac ? 'Finder' : '资源管理器'))
  }
})

test('the local browser edition keeps agent actions and hides system file actions', () => {
  const target = { id: 'f', path: '/p/a.md', name: 'a.md', kind: 'file' as const, size: 1, mtime: 1 }
  const dir = { id: 'd', path: '/p', name: 'p', kind: 'dir' as const, size: 0, mtime: 1 }
  const ids = JSON.stringify(fileMenu({ x: 0, y: 0, target, dir, isRoot: false }, { count: 0, mode: 'copy' }, true, true, true, 'zh-CN', false))
  assert.match(ids, /agent-reference/)
  assert.match(ids, /下载文件/)
  assert.doesNotMatch(ids, /reveal|"trash"|Finder|默认应用/)
})
