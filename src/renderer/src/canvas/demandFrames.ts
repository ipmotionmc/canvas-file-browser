/** For a canvas that nobody sees. A window in the background gets no animation frames and hardly any timers. */
export function unseenFrames() {
  const { port1, port2 } = new MessageChannel(), waiting = new Map<number, () => void>()
  let last = 0
  port1.onmessage = ({ data }) => { const run = waiting.get(data); waiting.delete(data); run?.() }
  return {
    next: (run: () => void) => { waiting.set(++last, run); port2.postMessage(last); return last },
    cancel: (id: number) => { waiting.delete(id) },
  }
}

// Every paint describes its own next deadline. An intervening input supersedes
// that deadline, e.g. moving off a file cancels its pending hover preview.
export class DemandFrames {
  private raf?: number
  private wake?: ReturnType<typeof setTimeout>
  private cleanup?: ReturnType<typeof setTimeout>
  private deadline = Infinity
  private stopped = false

  constructor(private paint: () => void, private idle: () => void,
    private schedule: { next(run: () => void): number; cancel(id: number): void } =
      { next: run => requestAnimationFrame(run), cancel: id => cancelAnimationFrame(id) }) {}

  get pending() { return this.raf !== undefined }

  request = () => {
    if (!this.stopped && !this.pending) this.raf = this.schedule.next(this.run)
  }

  // Called during paint for a future visual change that needs no intervening frames.
  at(time: number) {
    this.deadline = Math.min(this.deadline, time)
  }

  private run = () => {
    this.raf = undefined
    if (this.stopped) return
    clearTimeout(this.wake)
    clearTimeout(this.cleanup)
    this.deadline = Infinity
    this.paint()
    if (this.stopped || this.pending) return
    if (Number.isFinite(this.deadline)) {
      this.wake = setTimeout(this.request, Math.max(0, Math.ceil(this.deadline - performance.now())))
    }
    // Reclaim memory once after activity, without painting a cleanup frame.
    this.cleanup = setTimeout(this.idle, 2500)
  }

  dispose() {
    this.stopped = true
    if (this.raf !== undefined) this.schedule.cancel(this.raf)
    this.raf = undefined
    clearTimeout(this.wake)
    clearTimeout(this.cleanup)
  }
}
