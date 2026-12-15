import assert from 'node:assert/strict'
import test from 'node:test'
import { DemandFrames } from '../src/renderer/src/canvas/demandFrames.ts'

test('paints coalesce, supersede hover deadlines and perform one cleanup without a new paint', t => {
  const original = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame }
  const queue = new Map<number, FrameRequestCallback>()
  let next = 0
  globalThis.requestAnimationFrame = cb => { queue.set(next, cb); return next++ }
  globalThis.cancelAnimationFrame = id => { queue.delete(id) }
  t.after(() => Object.assign(globalThis, original))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(performance, 'now', () => 100)
  let paints = 0, trims = 0, hover = true
  const frames = new DemandFrames(() => {
    paints++
    if (hover) { frames.at(400); frames.at(900) }
  }, () => trims++)
  const paint = () => {
    assert.equal(queue.size, 1)
    const [id, callback] = queue.entries().next().value!
    queue.delete(id)
    callback(100)
  }
  frames.request()
  frames.request()
  paint()
  assert.equal(queue.size, 0)
  t.mock.timers.tick(299)
  assert.equal(queue.size, 0)
  t.mock.timers.tick(1)
  paint()
  hover = false
  frames.request()
  paint()
  t.mock.timers.tick(5000)
  assert.equal(queue.size, 0)
  assert.equal(paints, 3)
  assert.equal(trims, 1)
  hover = true
  frames.request()
  paint()
  frames.request()
  frames.dispose()
  t.mock.timers.tick(5000)
  frames.request()
  assert.equal(queue.size, 0)
  assert.equal(trims, 1)
})
