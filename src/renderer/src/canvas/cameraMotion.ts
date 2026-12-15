export type WheelMode = 'auto' | 'trackpad' | 'mouse'
type WheelSample = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'ctrlKey' | 'metaKey'> &
  { wheelDeltaY?: number }
type Pan = { kind: 'pan'; dx: number; dy: number }
type Zoom = { kind: 'zoom'; x: number; y: number; logScale: number }
type Motion = Pan | Zoom

/** Browser wheel events don't carry a device ID. Keep the decision stable
 * through momentum events whose deltas often become integral or vertical. */
export class WheelGesture {
  private last = -Infinity
  private pad = false

  reset() { this.last = -Infinity }

  read(e: WheelSample, mode: WheelMode, time: number, width: number, height: number) {
    const pixels = e.deltaMode === 0
    const dx = e.deltaX * (pixels ? 1 : e.deltaMode === 1 ? 16 : width)
    const dy = e.deltaY * (pixels ? 1 : e.deltaMode === 1 ? 16 : height)
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return
    if (e.ctrlKey || e.metaKey) {
      this.reset()
      if (!dy) return
      // Chromium reports native pinch as ctrl + pixel wheel. Never ease it twice.
      const speed = e.ctrlKey && pixels ? .01 : .0018
      return { kind: 'zoom' as const, logScale: limit(-dy * speed, .45), direct: true, dx, dy }
    }
    if (time - this.last > 180 || !pixels) {
      const legacy = e.wheelDeltaY
      this.pad = pixels && (dx !== 0 || !Number.isInteger(dy) ||
        (legacy ? legacy % 120 !== 0 : Math.abs(dy) < 40))
    }
    this.last = time
    const pan = mode === 'auto' ? this.pad : mode === 'trackpad'
    if (pan) return { kind: 'pan' as const, dx, dy }
    if (dy) return { kind: 'zoom' as const, logScale: limit(-dy * .0018, .36), direct: false, dx, dy }
  }
}

const limit = (v: number, max: number) => Math.min(max, Math.max(-max, v))

/** A single animated tail in screen pixels or logarithmic zoom. Integrating
 * the easing curve between ticks keeps total travel independent of frame rate. */
export class CameraMotion {
  private tail?: { motion: Motion; start: number; duration: number; remaining: number }
  private sample?: { time: number; vx: number; vy: number }

  cancel() { this.tail = this.sample = undefined }

  wheel(x: number, y: number, logScale: number, time: number) {
    const previous = this.tail
    this.cancel()
    if (previous?.motion.kind === 'zoom' && previous.motion.logScale * logScale > 0 &&
        time - previous.start < previous.duration &&
        Math.hypot(x - previous.motion.x, y - previous.motion.y) < 8) {
      logScale += previous.motion.logScale * previous.remaining
    }
    const immediate = logScale * .4
    const motion: Zoom = { kind: 'zoom', x, y, logScale: logScale - immediate }
    this.tail = { motion, start: time, duration: 100, remaining: 1 }
    return immediate
  }

  beginPan(time: number) {
    this.cancel()
    this.sample = { time, vx: 0, vy: 0 }
  }

  drag(dx: number, dy: number, time: number) {
    const last = this.sample
    if (!last) return
    const dt = time - last.time
    if (dt > 90) { this.beginPan(time); return }
    const interval = Math.max(4, dt)
    const weight = 1 - Math.exp(-interval / 24)
    const update = (speed: number, delta: number) =>
      (speed * delta < 0 ? 0 : speed * (1 - weight)) + delta / interval * weight
    this.sample = { time, vx: update(last.vx, dx), vy: update(last.vy, dy) }
  }

  release(time: number) {
    const last = this.sample
    this.sample = undefined
    if (!last || time - last.time > 45) return
    const speed = Math.hypot(last.vx, last.vy)
    if (speed < .32) return
    const distance = Math.min(108, (speed - .32) * 54)
    const motion: Pan = { kind: 'pan', dx: last.vx / speed * distance, dy: last.vy / speed * distance }
    this.tail = { motion, start: time, duration: 180, remaining: 1 }
  }

  get active() { return !!this.tail }

  step(time: number): Motion | undefined {
    const tail = this.tail
    if (!tail || time <= tail.start) return
    const { motion, start, duration } = tail
    const remaining = Math.max(0, 1 - (time - start) / duration) ** 3
    const amount = tail.remaining - remaining
    tail.remaining = remaining
    if (remaining === 0) this.tail = undefined
    return motion.kind === 'pan'
      ? { kind: 'pan', dx: motion.dx * amount, dy: motion.dy * amount }
      : { ...motion, logScale: motion.logScale * amount }
  }
}
