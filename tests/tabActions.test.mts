import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tabTargets, closeFileTabs, type TabAction } from '../src/renderer/src/workbench/tabActions.ts'
import type { Entry } from '../src/core/types.ts'

const tabs: Entry[] = Array.from('abcd', (id) => ({
  kind: 'file',
  id,
  name: id,
  path: '/' + id,
  mtime: 1,
  size: 1,
}))
const close = (target: number, action: TabAction, active?: number, editing?: number) =>
  closeFileTabs(tabs, tabTargets(tabs, tabs[target], action), tabs[active!]?.path, tabs[editing!]?.path)
test('tab menu actions respect target order, including right-click on inactive tabs', () => {
  assert.deepEqual(close(1, 'left', 3), { tabs: tabs.slice(1) })
  assert.deepEqual(close(1, 'right', 0), { tabs: tabs.slice(0, 2) })
  assert.deepEqual(close(0, 'left', 0), { tabs })
  assert.deepEqual(close(3, 'right', 2), { tabs })
  assert.deepEqual(close(0, 'others', 0), { tabs: [tabs[0]] })
  assert.equal(close(1, 'others', 3).preview?.files[0], tabs[1])
  assert.deepEqual(close(2, 'all', 2), { tabs: [], preview: null })
})
test('closing active file previews the next, then the previous, without autoplay or activating the browser', () => {
  assert.deepEqual(close(1, 'close', 1).preview, { files: [tabs[2]], index: 0, restored: true })
  assert.equal(close(3, 'close', 3).preview?.files[0], tabs[2])
  assert.deepEqual(close(1, 'all'), { tabs: [] })
  assert.deepEqual(close(2, 'close', 0), { tabs: [tabs[0], tabs[1], tabs[3]] })
})
test('protect edits and never close a replacement or a file opened after the menu', () => {
  assert.deepEqual(close(2, 'all', 1, 1), { tabs: [tabs[1]] })
  assert.deepEqual(close(1, 'close', 1, 1), { tabs })
  const replacement = { ...tabs[0], id: 'new' }
  const extra = { ...tabs[2], path: '/new' }
  assert.deepEqual(closeFileTabs([replacement, ...tabs.slice(1), extra], tabs, '/a'), {
    tabs: [replacement, extra],
  })
})
