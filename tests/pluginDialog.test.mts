import assert from 'node:assert/strict'
import test from 'node:test'
import { dialogOptions, dialogSize, dialogState, mayPass, textOptions } from '../src/core/pluginDialog.ts'

test('a dialog keeps its size in the usual window, grows with a large one and leaves room in a small one', () => {
  const board = { width: 1120, height: 680 }
  assert.deepEqual(dialogSize(board, 1440, 900), board)
  assert.deepEqual(dialogSize(board, 2880, 1800), { width: 1792, height: 1088 })
  assert.deepEqual(dialogSize(board, 5000, 900), board, 'only as far as both sides allow')
  assert.deepEqual(dialogSize(board, 1040, 700), { width: 957, height: 602 })
  assert.deepEqual(dialogSize({}, 1440, 900), { width: 720, height: 520 })
})
test('what connects a page and names an extension stays with the window', () => {
  for (const data of [{ type: 'ui/toast' }, { bohu: 'extension' }, 'text', 7, null, undefined, [1]]) assert.equal(mayPass(data), true, JSON.stringify(data))
  for (const data of [{ bohu: 'hello', secret: 'x' }, { bohu: 'connect' }, { bohu: 'dialog', what: 'close' }, { bohu: null }]) assert.equal(mayPass(data), false, JSON.stringify(data))
})
test('the title bar takes a few short buttons and nothing else', () => {
  const ok = { title: '画板', status: '未保存', tone: 'warn', actions: [{ id: 'save', label: '保存', primary: true, disabled: false }] }
  assert.deepEqual(dialogState.parse(ok), ok)
  for (const bad of [{ tone: 'loud' }, { actions: Array(5).fill({ id: 'a', label: 'a' }) }, { actions: [{ id: 'a', label: 'x'.repeat(21) }] }, { html: '<b>' }]) assert.equal(dialogState.safeParse(bad).success, false, JSON.stringify(bad))
  assert.equal(dialogOptions.safeParse({}).success, false)
  assert.equal(dialogOptions.safeParse({ title: '画板', url: 'https://example.com' }).success, false)
})
test('a text is edited with a title, and nothing else can be asked for', () => {
  assert.equal(textOptions.safeParse({ title: 'JSON', text: '', note: '缺少插件', width: 640, height: 460 }).success, true)
  for (const bad of [{ text: 'a' }, { title: 'a' }, { title: 'a', text: 'a', query: {} }]) assert.equal(textOptions.safeParse(bad).success, false, JSON.stringify(bad))
})
