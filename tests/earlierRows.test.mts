import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageStart } from '../src/renderer/src/agent/earlierRows.ts'
import type { TimelineRow } from '../src/renderer/src/agent/timeline.ts'

const row = (role: 'user' | 'assistant', i: number, steering = false) =>
  ({ kind: 'message', id: String(i), message: { id: String(i), role, text: '', at: i, steering } }) as TimelineRow

test('a page starts with a nearby question, always moves back, and reaches the first message', () => {
  const rows = Array.from({ length: 200 }, (_, i) => row(i % 15 ? 'assistant' : 'user', i))
  assert.equal(pageStart(rows, 200), 150)
  let start = rows.length, pages = 0
  while (start) { const next = pageStart(rows, start); assert.ok(next < start); start = next; pages++ }
  assert.ok(pages <= 5)
  assert.equal(pageStart(rows.slice(0, 30), 30), 0)
  // A follow-up sent during a turn is not a question of its own, and a long answer cannot be searched forever.
  assert.equal(pageStart(rows.map((_, i) => row(i ? 'user' : 'assistant', i, true)), 200), 160)
})
