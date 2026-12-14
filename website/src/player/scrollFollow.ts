/** User intent controls following; content growth and programmatic scroll events do not. */
export class ScrollFollow {
  following = true
  private gestureUntil = -Infinity
  interact(now: number) { this.following = false; this.gestureUntil = now + 800 }
  wheel(deltaY: number, atBottom: boolean, now: number) {
    if (!deltaY) return
    this.interact(now)
    if (deltaY > 0 && atBottom) this.resume()
  }
  scrolled(atBottom: boolean, hasSelection: boolean, now: number) {
    if (now <= this.gestureUntil && !hasSelection) this.following = atBottom
  }
  resume() { this.following = true; this.gestureUntil = -Infinity }
}
