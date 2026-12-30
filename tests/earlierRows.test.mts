import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageStart, trimmedStart } from '../src/renderer/src/agent/earlierRows.ts'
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

test('a conversation that stays open keeps only its latest part, and short growth moves nothing', () => {
  const rows = Array.from({ length: 700 }, (_, i) => row(i % 15 ? 'assistant' : 'user', i))
  assert.equal(trimmedStart(rows.slice(0, 120), 0), 0)
  let start = 0, most = 0
  for (let n = 1; n <= rows.length; n++) { start = trimmedStart(rows.slice(0, n), start); most = Math.max(most, n - start) }
  assert.equal(most, 120)
  assert.ok(start > 580)
})
