import { thumbnailEdge, type ThumbnailEdge } from '@core/thumbnail'
import { entryRevision, type Entry } from '@core/types'

type Load = (entry: Entry, edge: ThumbnailEdge) => Promise<Blob | null>

// Share compressed bytes only. Each view owns its own bitmap or object URL.
export class PreviewCache {
  private ready = new Map<string, Blob>()
  private pending = new Map<string, { promise: Promise<Blob | null>; callers: Set<AbortSignal | undefined> }>()
  private queue: (() => void)[] = []
  private active = 0
  private bytes = 0

  constructor(private load: Load, private budget = 24 * 1024 ** 2) {}

  get(entry: Entry, pixels: number, signal?: AbortSignal): Promise<Blob | null> {
    if (signal?.aborted) return Promise.resolve(null)
    const edge = thumbnailEdge(pixels)
    const key = entryRevision(entry) + ':' + edge
    const hit = this.ready.get(key)
    if (hit) {
      this.ready.delete(key)
      this.ready.set(key, hit)
      return Promise.resolve(hit)
    }
    const pending = this.pending.get(key)
    if (pending) {
      pending.callers.add(signal)
      return pending.promise
    }
    const callers = new Set([signal])
    const promise = this.run(entry, edge, callers).then(blob => {
      if (blob && blob.size <= this.budget) {
        this.ready.set(key, blob)
        this.bytes += blob.size
        while (this.bytes > this.budget || this.ready.size > 1024) {
          const [old, value] = this.ready.entries().next().value!
          this.ready.delete(old)
          this.bytes -= value.size
        }
      }
      return blob
    }).finally(() => this.pending.delete(key))
    this.pending.set(key, { promise, callers })
    return promise
  }

  private async run(entry: Entry, edge: ThumbnailEdge, callers: Set<AbortSignal | undefined>) {
    if (this.active < 6) this.active++
    else await new Promise<void>(resolve => this.queue.push(resolve))
    try {
      if (![...callers].some(signal => !signal?.aborted)) return null
      return await this.load(entry, edge)
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.active--
    }
  }
}
