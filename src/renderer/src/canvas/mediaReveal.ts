import { detailOpacity } from './folderOverview'

export const REVEAL_MS = 170

// Only remember what the last visible frame painted. The stores retain sole
// ownership of bitmaps, so a fade cannot pin (or draw) an evicted image.
export class MediaReveal {
  private frame = -2
  private revision = ''
  private waiting = false
  private started?: number
  private refining = false
  private refinedAt?: number
  aspect = 1
  opacity = 1
  sharpness = 1

  update(frame: number, time: number, revision: string, aspect: number, ready: boolean,
    level: 'preview' | 'original' | 'single') {
    if (this.revision !== revision || frame > this.frame + 1) {
      this.waiting = this.refining = false
      this.started = this.refinedAt = undefined
    }
    this.revision = revision
    this.frame = frame
    if (!ready) {
      this.aspect = aspect
      this.started = undefined
    } else if (this.waiting) this.started = time
    this.waiting = !ready
    this.opacity = !ready ? 0 : this.started === undefined ? 1 : detailOpacity(time - this.started, 0, REVEAL_MS)

    // The original may arrive during the first fade. Keep the two clocks
    // independent so a resolution upgrade never restarts the placeholder.
    if (level !== 'original') this.refinedAt = undefined
    else if (this.refining) this.refinedAt = time
    this.refining = ready && level === 'preview'
    this.sharpness = this.refinedAt === undefined ? 1 : detailOpacity(time - this.refinedAt, 0, 120)
    return this.opacity < 1 || this.refining || this.sharpness < 1
  }
}
