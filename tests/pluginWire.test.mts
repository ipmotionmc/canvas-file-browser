import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bounded, replySchema, requestSchema } from '../src/core/pluginWire.ts'

test('private RPC rejects missing results, unbounded graphs and orphan calls', () => {
  assert.equal(replySchema.safeParse({ type: 'ok', id: 1 }).success, false)
  assert.equal(requestSchema.safeParse({ type: 'call', id: 0, input: {} }).success, false)
  assert.equal(replySchema.safeParse({ type: 'progress', id: 2, progress: 1.2 }).success, false)
  assert.equal(bounded({ clips: [{ source: 'clip.mp4', in: 0, out: 4 }] }), true)
  assert.equal(bounded(new Uint8Array(4194305)), false)
  const loop: unknown[] = []
  loop.push(loop)
  assert.equal(bounded(loop), false)
})
