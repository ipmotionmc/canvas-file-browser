import test from 'node:test'
import assert from 'node:assert/strict'
import { CameraMotion, WheelGesture } from '../src/renderer/src/canvas/cameraMotion.ts'

const event = { deltaX: 0, deltaY: 7, deltaMode: 0, ctrlKey: false, metaKey: false }

test('a vertical touchpad gesture stays a pan through large integral momentum samples', () => {
  const wheel = new WheelGesture()
  const auto = (deltaY: number, t: number) => wheel.read({ ...event, deltaY }, 'auto', t, 800, 600)
  assert.equal(auto(4, 0)?.kind, 'pan')
  assert.equal(auto(100, 16)?.kind, 'pan')
  assert.equal(auto(120, 32)?.kind, 'pan')
  assert.equal(auto(100, 300)?.kind, 'zoom')
  assert.equal(auto(1, 320)?.kind, 'zoom')
  assert.equal(wheel.read({ ...event, ctrlKey: true }, 'mouse', 332, 800, 600)?.direct, true)
  assert.equal(auto(5, 342)?.kind, 'pan')
  assert.equal(wheel.read(event, 'mouse', 360, 800, 600)?.kind, 'zoom')
  assert.equal(wheel.read({ ...event, deltaY: 0 }, 'auto', 370, 800, 600), undefined)
})

test('wheel units and explicit device overrides yield predictable distances', () => {
  const wheel = new WheelGesture()
  const lines = { ...event, deltaMode: 1, deltaY: 3 }
  const zoom = wheel.read(lines, 'auto', 1, 800, 600)
  assert.equal(zoom?.kind, 'zoom')
  if (zoom?.kind === 'zoom') assert.equal(zoom.logScale, -48 * .0018)
  assert.deepEqual(wheel.read(lines, 'trackpad', 2, 800, 600), { kind: 'pan', dx: 0, dy: 48 })
  assert.deepEqual(wheel.read({ ...event, deltaX: 1, deltaY: -1, deltaMode: 2 }, 'trackpad', 3, 800, 600),
    { kind: 'pan', dx: 800, dy: -600 })
  wheel.reset()
  assert.equal(wheel.read({ ...event, wheelDeltaY: -120 }, 'auto', 4, 800, 600)?.kind, 'zoom')
})

test('wheel easing preserves total zoom at 60 and 120 Hz, and reverses without trailing movement', () => {
  for (const hz of [60, 120]) {
    const motion = new CameraMotion()
    let sum = motion.wheel(210, 330, .18, 0)
    assert.ok(sum > 0 && sum < .18)
    sum += motion.wheel(210, 330, .18, 2)
    for (let i = 1; i <= hz; i++) {
      const step = motion.step(i * 1000 / hz)
      if (!step) break
      assert.equal(step.kind, 'zoom')
      if (step.kind === 'zoom') {
        assert.equal(step.x, 210)
        assert.equal(step.y, 330)
        sum += step.logScale
      }
    }
    assert.ok(Math.abs(sum - .36) < 1e-9)
    motion.wheel(10, 50, .18, 2000)
    assert.ok(motion.wheel(10, 50, -.18, 2010) < 0)
    const next = motion.step(2020)
    assert.ok(next?.kind === 'zoom' && next.logScale < 0)
    motion.cancel()
    assert.equal(motion.step(2030), undefined)
  }
})

test('drag inertia is bounded, follows the last direction, and stops on a pause or fresh input', () => {
  const motion = new CameraMotion()
  motion.beginPan(0)
  motion.drag(40, 0, 16)
  motion.drag(-80, 0, 32)
  motion.release(35)
  let travel = 0
  for (const t of [50, 99, 162, 250]) {
    const step = motion.step(t)
    assert.ok(step?.kind === 'pan' && step.dx < 0 && step.dy === 0)
    travel += step.dx
  }
  assert.ok(travel >= -108)
  assert.equal(motion.step(300), undefined)
  motion.beginPan(300)
  motion.drag(32, 0, 316)
  motion.release(400)
  assert.equal(motion.step(415), undefined)
  motion.beginPan(500)
  motion.drag(72, 0, 516)
  motion.release(520)
  motion.beginPan(525)
  assert.equal(motion.step(532), undefined)
})
