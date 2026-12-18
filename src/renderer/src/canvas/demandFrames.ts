// Every paint describes its own next deadline. An intervening input supersedes
// that deadline, e.g. moving off a file cancels its pending hover preview.
export class DemandFrames {
  private raf?: number
  private wake?: ReturnType<typeof setTimeout>
  private cleanup?: ReturnType<typeof setTimeout>
  private deadline = Infinity
  private stopped = false

  constructor(private paint: () => void, private idle: () => void) {}

  get pending() { return this.raf !== undefined }

  request = () => {
    if (!this.stopped && !this.pending) this.raf = requestAnimationFrame(this.run)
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
    if (this.raf !== undefined) cancelAnimationFrame(this.raf)
    this.raf = undefined
    clearTimeout(this.wake)
    clearTimeout(this.cleanup)
  }
}
