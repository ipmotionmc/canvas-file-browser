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

import { healthCheck } from '../src/main/plugins/health.ts'

test('resource supervision allows spikes and trips on sustained pressure', () => {
  const memory = healthCheck()
  assert.equal(memory(0, 800 * 1024), undefined)
  assert.equal(memory(2000, 200 * 1024), undefined)
  assert.equal(memory(4000, 800 * 1024), undefined)
  assert.match(memory(6000, 800 * 1024)!, /memory/)
  const cpu = healthCheck()
  for (let i = 0; i < 30; i += 2) assert.equal(cpu(i * 1000, 500, i), undefined)
  assert.match(cpu(30000, 500, 30)!, /CPU/)
})
