import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latestUpdates } from '../src/renderer/src/agent/latestUpdates.ts'
import { same } from '../src/renderer/src/agent/same.ts'

type Update = { id: string; n: number; status?: string }
/** A window that needs `cost` for each update, with updates arriving on their own schedule. */
function computer(cost: number) {
  let clock = 0, status = ''
  const timers: { at: number; run: () => void }[] = [], drawn: (Update & { at: number })[] = []
  const updates = latestUpdates<Update>({
    key: u => u.id, now: () => clock, later: (run, ms) => { timers.push({ at: clock + ms, run }) },
    urgent: u => !!u.status && u.status !== status,
    apply: u => { status = u.status ?? status; clock += cost; drawn.push({ ...u, at: clock }) },
  })
  const until = (end: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      if (!timers.length || timers[0].at > end) break
      const timer = timers.shift()!
      clock = Math.max(clock, timer.at); timer.run()
    }
    clock = Math.max(clock, end)
  }
  return { ...updates, until, drawn }
}

test('a slow window skips to the newest update instead of falling behind, and ends on the last one', () => {
  const slow = computer(200)
  for (let n = 0; n < 100; n++) { slow.until(n * 80); slow.push({ id: 'a', n }) }
  slow.until(20000)
  assert.equal(slow.drawn.at(-1)!.n, 99)
  assert.ok(slow.drawn.length <= 21, slow.drawn.length + ' drawn')
  for (const { n, at } of slow.drawn) assert.ok(at - n * 80 <= 800, 'update ' + n + ' came after ' + (at - n * 80))
})

test('a fast window draws every update at once', () => {
  const fast = computer(1)
  for (let n = 0; n < 50; n++) { fast.until(n * 80); fast.push({ id: 'a', n }) }
  assert.deepEqual(fast.drawn.map(u => u.n), Array.from({ length: 50 }, (_, n) => n))
})

test('each conversation keeps its own newest update, a change of state is never skipped, and older news is dropped', () => {
  const window = computer(100)
  window.push({ id: 'a', n: 1 }); window.push({ id: 'a', n: 2 }); window.push({ id: 'b', n: 3 }); window.push({ id: 'a', n: 4 })
  window.until(1000)
  assert.deepEqual(window.drawn.map(u => u.n), [1, 4, 3])
  window.push({ id: 'a', n: 5 }); window.push({ id: 'a', n: 6 }); window.push({ id: 'a', n: 7, status: 'done' })
  assert.deepEqual(window.drawn.slice(3).map(u => u.n), [5, 7])
  window.push({ id: 'b', n: 8 }); window.drop('b')
  window.until(5000)
  assert.deepEqual(window.drawn.slice(3).map(u => u.n), [5, 7])
})

test('copies are the same until something in them differs', () => {
  const row = () => ({ kind: 'tools', files: new Map([['a', 'b']]), tools: [{ id: '1', text: 'x', step: { targets: ['p'] } }], active: undefined })
  assert.ok(same(row(), structuredClone(row())))
  assert.ok(!same(row(), { ...row(), files: new Map([['a', 'c']]) }))
  assert.ok(!same(row(), { ...row(), tools: [...row().tools, { id: '2' }] }))
  assert.ok(!same({ a: undefined }, { b: undefined }))
  assert.ok(!same([], {})); assert.ok(!same(new Map(), {})); assert.ok(!same({}, new Map())); assert.ok(!same(null, {}))
})
