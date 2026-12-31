import test from 'node:test'
import assert from 'node:assert/strict'

const kept = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) } } })
const { closeItems, dropContext, enterProject, leaveProject, messageContext, openItem, setContext, setItems, useProjectTabs } = await import('../src/renderer/src/projects/tabs.ts')
const { useUi } = await import('../src/renderer/src/ui/store.ts')
const now = () => { const { open, at } = useProjectTabs.getState(); return [open.map((t) => t.name).join(' '), at] }
const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() }))

test('a project opens where it was left, and begins with the first thing in it', () => {
  enterProject('/x')
  assert.deepEqual(setItems('/other', [a]), { id: null }, 'a page that is over changes nothing')
  assert.deepEqual([setItems('/x', []), now()], [{ id: null }, ['', null]])
  assert.deepEqual([setItems('/x', [a, b, c]), now()], [{ id: 'a' }, ['A', 'a']])
  openItem('c'); openItem('b'); openItem('gone')
  assert.deepEqual(now(), ['A C B', 'b'])
  leaveProject('/x'); enterProject('/y')
  assert.deepEqual(now(), ['', null])
  enterProject('/x')
  assert.deepEqual(now(), ['A C B', 'b'], 'before its page has said anything')
  // Renamed there, and one of them deleted.
  assert.deepEqual([setItems('/x', [{ ...a, name: '甲' }, c]), now()], [{ id: 'c' }, ['甲 C', 'c']])
  closeItems((id) => id === 'c'); closeItems(() => true)
  assert.deepEqual(now(), ['', null])
  leaveProject('/x'); enterProject('/x')
  assert.deepEqual(setItems('/x', [a]), { id: null }, 'closed is not the same as never opened')
})

test('closing goes on with the one to the right, then the last one', () => {
  enterProject('/z'); setItems('/z', [a, b, c]); openItem('b'); openItem('c'); openItem('b')
  closeItems((id) => id === 'a'); assert.deepEqual(now(), ['B C', 'b'])
  closeItems((id) => id === 'b'); assert.deepEqual(now(), ['C', 'c'])
  closeItems((id) => id === 'c'); assert.deepEqual(now(), ['', null])
})

test('what is in front of the user goes with a message, and what they took off stays off until it is different', () => {
  enterProject('/z')
  const view = { id: 'view', text: '镜头表' }, rows = { id: 'rows', text: '1,2', label: '已选 2 行' }
  setContext('/other', [view]); assert.equal(messageContext('/z'), undefined)
  setContext('/z', [view, rows]); assert.deepEqual(messageContext('/z'), [view, rows])
  assert.equal(messageContext('/y'), undefined)
  dropContext(rows); assert.deepEqual(messageContext('/z'), [view])
  setContext('/z', [{ ...view, text: '场地' }, rows]); assert.deepEqual(messageContext('/z')!.map((i) => i.id), ['view'])
  setContext('/z', [view, { ...rows, text: '3' }]); assert.deepEqual(messageContext('/z')!.map((i) => i.text), ['镜头表', '3'])
  useUi.setState({ preview: { files: [{ path: '/z/小结.md' } as any], index: 0 } })
  assert.deepEqual(messageContext('/z')!.map((i) => i.text), ['打开的文件：/z/小结.md'], 'a file covers the page')
  useUi.setState({ preview: null, browser: 'visible' })
  assert.equal(messageContext('/z'), undefined)
})
