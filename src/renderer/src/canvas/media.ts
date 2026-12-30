import { thumbnailEdge } from '@core/thumbnail'
import { browserPlayable, entryRevision, type Entry, type FileSource } from '@core/types'

// Decoded RGBA estimates, independent of compressed preview storage.
const THUMB_BYTES = 96 * 1024 ** 2
const HIRES_BYTES = 64 * 1024 ** 2

type Img = ImageBitmap | HTMLImageElement
const THUMB_SIZE = 320
const THUMB_CAP = 1500
const HIRES_CAP = 12
const CONCURRENCY = 6
const PREFETCH_LIMIT = CONCURRENCY - 2
const VIEWPORT_QUEUE = CONCURRENCY * 16

const key = entryRevision

class FailedPreviews {
  private until = new Map<string, number>()
  add(k: string) {
    if (this.until.size >= 2048) this.until.delete(this.until.keys().next().value!)
    this.until.set(k, Date.now() + 30000)
  }
  has(k: string) { return (this.until.get(k) ?? 0) > Date.now() }
  clear() { this.until.clear() }
}

export class ThumbStore {
  private cache = new Map<string, { image: Img; edge: number; seen: number }>()
  private bytes = 0
  // Capacity evictions can otherwise cause a decode → repaint → decode loop.
  // Only reduce the tier of an entry that was actually used in this frame.
  private limits = new Map<string, number>()
  resetView() { this.limits.clear() }
  private failed = new FailedPreviews()
  private queue = new Map<string, { entry: Entry; edge: number; frame: number; background: boolean }>()
  // Explicit layout requests can outlive the viewport. Keep them FIFO and
  // separate so a large gallery does not turn each dequeue into a full scan.
  private prepared = new Map<string, Entry>()
  private inFlight = new Set<string>()
  private waiters = new Map<string, ((image: Img | null) => void)[]>()
  private running = 0
  private generation = 0
  private disposed = false
  frame = 0

  constructor(private source: FileSource, private onReady?: (entry: Entry) => void, private onMiss?: () => void) {}

  /** Opportunistic far-view reads must not flood or displace the foreground queue. */
  prefetch(entry: Entry) {
    if (this.disposed) return false
    const k = key(entry)
    const queued = this.queue.get(k)
    if (queued) { if (queued.background) queued.frame = this.frame; return false }
    if (this.limits.get(k) === 0 || this.queue.size >= CONCURRENCY * 2 || this.cache.has(k) || this.failed.has(k) ||
        this.inFlight.has(k) || this.prepared.has(k)) return false
    this.queue.set(k, { entry, edge: 128, frame: this.frame, background: true })
    this.pump()
    return true
  }

  /** The same bytes under another path: a file that was moved keeps its picture instead of loading it again. */
  moved(from: Entry, to: Entry) {
    const old = key(from), next = key(to), hit = this.cache.get(old)
    if (!hit || old === next || this.cache.has(next) || from.id !== to.id || from.mtime !== to.mtime || from.size !== to.size) return
    this.cache.delete(old)
    this.cache.set(next, hit)
  }

  get size() { return this.cache.size }
  get pending() { return this.running > 0 || this.queue.size > 0 || this.prepared.size > 0 }
  peek(entry: Entry, revision = key(entry)) {
    const hit = this.cache.get(revision)
    if (hit) hit.seen = this.frame
    return hit?.image ?? null
  }

  // Drop obsolete work even when all decoders are blocked on slow I/O.
  endFrame(hidden = false) {
    for (const [k, request] of this.queue) {
      if (hidden || this.frame - request.frame > (request.background ? 3 : 0)) this.queue.delete(k)
    }
  }

  trim(hidden = false, graceFrames = 2) {
    for (const [k, item] of this.cache) {
      if (this.bytes <= (hidden ? 12 : 32) * 1024 ** 2) break
      if (hidden || this.frame - item.seen > graceFrames) this.evict(k)
    }
  }

  clear() {
    this.generation++
    this.resetView()
    this.cache.forEach(({ image }) => { if ('close' in image) image.close() })
    this.bytes = 0
    this.cache.clear(); this.failed.clear(); this.queue.clear(); this.prepared.clear(); this.inFlight.clear()
    this.waiters.forEach(waiting => waiting.forEach(resolve => resolve(null)))
    this.waiters.clear()
  }

  dispose() { this.disposed = true; this.clear() }

  /** Explicit gallery and overview actions share the bounded thumbnail queue. */
  prepare(entries: Entry[]): Promise<({ width: number; height: number } | null)[]> {
    if (this.disposed) return Promise.resolve(entries.map(() => null))
    return Promise.all(entries.map(entry => new Promise<{ width: number; height: number } | null>(resolve => {
      const k = key(entry), cached = this.peek(entry)
      const dimensions = (image: Img | null) => resolve(image ? { width: image.width, height: image.height } : null)
      if (cached || this.failed.has(k)) { dimensions(cached); return }
      const waiting = this.waiters.get(k) ?? []
      waiting.push(dimensions); this.waiters.set(k, waiting)
      if (!this.inFlight.has(k)) {
        this.queue.delete(k)
        this.prepared.set(k, entry)
        this.pump()
      }
    })))
  }

  /** 有就返回并刷新 LRU；没有就登记请求（按最近一次需要的帧号排优先级） */
  get(entry: Entry, pixels = THUMB_SIZE): Img | null {
    if (this.disposed) return null
    const k = key(entry)
    const hit = this.cache.get(k)
    const edge = Math.min(this.limits.get(k) ?? 768, thumbnailEdge(pixels))
    if (!edge) return hit?.image ?? null
    if (hit) {
      hit.seen = this.frame
      this.cache.delete(k)
      this.cache.set(k, hit)
      if (hit.edge >= edge) return hit.image
    }
    if (!this.failed.has(k) && !this.inFlight.has(k) &&
        (this.queue.size < VIEWPORT_QUEUE || this.queue.has(k) || this.running < CONCURRENCY)) {
      this.queue.set(k, { entry, edge, frame: this.frame, background: false })
      this.pump()
    }
    // The current bitmap stays drawable throughout an upgrade, even on failure.
    return hit?.image ?? null
  }

  private evict(k: string) {
    const old = this.cache.get(k)
    if (!old) return
    this.cache.delete(k)
    this.bytes -= old.image.width * old.image.height * 4
    if ('close' in old.image) old.image.close()
  }

  private pump() {
    while (!this.disposed && this.running < CONCURRENCY && (this.queue.size || this.prepared.size)) {
      let best: string | null = null, bestFrame = -1, background = true
      for (const [k, v] of this.queue) {
        // Keep slots free for a zoom-in or hover. A real get() also upgrades
        // the matching queued preview without starting a duplicate decode.
        if (v.background && (!background || this.running >= PREFETCH_LIMIT)) continue
        if (v.background !== background || v.frame > bestFrame) {
          best = k
          bestFrame = v.frame
          background = v.background
        }
      }
      const k = best && !background ? best : this.prepared.keys().next().value ?? best
      if (!k) return
      const queued = this.queue.get(k)
      const entry = queued?.entry ?? this.prepared.get(k)!
      const edge = queued?.edge ?? THUMB_SIZE
      this.queue.delete(k)
      this.prepared.delete(k)
      this.inFlight.add(k)
      this.running++
      const generation = this.generation
      this.load(entry, edge).catch(() => null).then(img => {
        if (generation !== this.generation) { if (img && 'close' in img) img.close(); return }
        if (img) {
          this.evict(k)
          this.cache.set(k, { image: img, edge, seen: this.frame })
          this.bytes += img.width * img.height * 4
          while (this.cache.size > THUMB_CAP || (this.cache.size > 1 && this.bytes > THUMB_BYTES)) {
            const [oldKey, old] = this.cache.entries().next().value!
            if (this.frame && old.seen === this.frame)
              this.limits.set(oldKey, old.edge > 320 ? 320 : old.edge > 128 ? 128 : 0)
            this.evict(oldKey)
          }
          this.onReady?.(entry)
        } else { this.failed.add(k); this.onMiss?.() }
        this.waiters.get(k)?.forEach(resolve => resolve(img))
        this.waiters.delete(k)
      }).finally(() => {
        if (generation === this.generation) this.inFlight.delete(k)
        this.running--; this.pump()
      })
    }
  }

  // Native and replay sources can return more pixels than requested.
  private async bitmap(blob: Blob, edge: number) {
    const raw = await createImageBitmap(blob)
    const scale = edge / Math.max(raw.width, raw.height)
    if (scale >= 1) return raw
    try {
      return await createImageBitmap(raw, {
        resizeWidth: Math.max(1, Math.round(raw.width * scale)),
        resizeHeight: Math.max(1, Math.round(raw.height * scale)), resizeQuality: 'medium',
      })
    } finally { raw.close() }
  }

  private async load(entry: Entry, edge: number): Promise<Img | null> {
    try {
      const blob = await this.source.thumbnail(entry, edge)
      if (blob) return await this.bitmap(blob, edge)
    } catch { if (this.source.remoteThumbnails) return null }
    if (this.source.remoteThumbnails && (entry.fileType !== 'image' || entry.size > 512 * 1024)) return null
    if (!browserPlayable(entry.name)) return null
    const url = this.source.contentUrl(entry)
    try {
      if (entry.fileType === 'image') {
        const blob = await (await fetch(url)).blob()
        return await this.bitmap(blob, edge)
      }
      if (entry.fileType === 'video') return await videoFrame(url, edge)
    } catch { /* 解码失败 */ }
    return null
  }
}

/** 渲染进程兜底：用 <video> 抽一帧 */
function videoFrame(url: string, edge: number): Promise<ImageBitmap | null> {
  return new Promise(resolve => {
    const v = document.createElement('video')
    v.muted = true; v.preload = 'auto'; v.src = url
    const done = (r: ImageBitmap | null) => { clearTimeout(timer); v.removeAttribute('src'); v.load(); resolve(r) }
    const timer = setTimeout(() => done(null), 8000)
    v.onerror = () => done(null)
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 0) * 0.1) }
    v.onseeked = () => {
      const scale = edge / Math.max(v.videoWidth, v.videoHeight, 1)
      const w = Math.max(1, Math.round(v.videoWidth * scale)), h = Math.max(1, Math.round(v.videoHeight * scale))
      const c = document.createElement('canvas'); c.width = w; c.height = h || Math.round(w * 9 / 16)
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
      createImageBitmap(c).then(done, () => done(null))
    }
  })
}

/** 大图地址：浏览器能解码就直接读原文件，否则（HEIC、TIFF…）让原生侧生成 2048px 的 JPEG。调用方负责释放 blob: 地址 */
export async function largeImageUrl(source: FileSource, entry: Entry): Promise<string | null> {
  if (browserPlayable(entry.name)) return source.contentUrl(entry)
  try {
    const blob = await source.thumbnail(entry, 2048)
    return blob ? URL.createObjectURL(blob) : null
  } catch { return null }
}

// Explicit full-screen preview still uses largeImageUrl. Zooming on the
// canvas must not implicitly download the full remote file.
async function canvasImageUrl(source: FileSource, entry: Entry) {
  if (!source.remoteThumbnails && entry.size <= 2 * 1024 ** 2) return largeImageUrl(source, entry)
  const blob = await source.thumbnail(entry, 2048)
  if (blob) return URL.createObjectURL(blob)
  return !source.remoteThumbnails && browserPlayable(entry.name) ? source.contentUrl(entry) : null
}

export class HiresStore {
  private cache = new Map<string, HTMLImageElement>()
  private limited = new Set<string>()
  resetView() { this.limited.clear() }
  private decoding = new WeakSet<HTMLImageElement>()
  private seen = new WeakMap<HTMLImageElement, number>()
  private failed = new FailedPreviews()
  private disposed = false
  constructor(private source: FileSource, private repaint?: () => void) {}

  private release(image: HTMLImageElement) {
    image.onerror = image.onload = null
    if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
    image.removeAttribute('src')
  }

  clear() {
    this.resetView()
    this.cache.forEach(image => this.release(image))
    this.cache.clear(); this.failed.clear()
  }

  dispose() { this.disposed = true; this.clear() }

  trim(time: number) {
    for (const [k, image] of this.cache) {
      if (time - (this.seen.get(image) ?? 0) < 2000) continue
      this.cache.delete(k)
      this.release(image)
    }
  }

  peek(entry: Entry) {
    if (!this.cache.size) return null
    const image = this.cache.get(key(entry))
    if (image) this.seen.set(image, performance.now())
    return image?.complete && image.naturalWidth && !this.decoding.has(image) ? image : null
  }

  get(entry: Entry): HTMLImageElement | null {
    if (this.disposed) return null
    const k = key(entry)
    const hit = this.cache.get(k)
    if (hit) { this.cache.delete(k); this.cache.set(k, hit); return this.peek(entry) }
    if (this.failed.has(k) || this.limited.has(k)) return null
    const img = new Image()
    img.decoding = 'async'
    const fail = () => {
      if (this.cache.get(k) !== img) return
      this.cache.delete(k); this.failed.add(k); this.release(img)
    }
    img.onerror = fail
    if (!img.decode && this.repaint) img.onload = this.repaint
    this.cache.set(k, img)
    this.seen.set(img, performance.now())
    canvasImageUrl(this.source, entry).then(url => {
      // An evicted/replaced request may still finish. It no longer owns a cache slot.
      if (this.cache.get(k) !== img) { if (url?.startsWith('blob:')) URL.revokeObjectURL(url); return }
      if (!url) return fail()
      img.src = url
      if (img.decode) {
        this.decoding.add(img)
        img.decode().then(() => {
          this.decoding.delete(img)
          if (this.cache.get(k) !== img) return
          this.repaint?.()
          let bytes = 0
          for (const [id, image] of [...this.cache].reverse()) {
            if (this.decoding.has(image)) continue
            const size = image.naturalWidth * image.naturalHeight * 4
            if (bytes && bytes + size > HIRES_BYTES) {
              this.limited.add(id)
              this.cache.delete(id)
              this.release(image)
            } else bytes += size
          }
        }, fail)
      }
    }, fail)
    while (this.cache.size > HIRES_CAP) {
      const [oldK, old] = this.cache.entries().next().value!
      this.limited.add(oldK)
      this.cache.delete(oldK); this.release(old)
    }
    return null
  }
}

/** 悬停播放：全局只有一个 <video>，静音循环 */
export class HoverVideo {
  readonly el = document.createElement('video')
  current: Entry | null = null
  private failed = new Set<string>()

  private callback?: number

  constructor(private source: FileSource, private repaint?: () => void) {
    this.el.muted = true; this.el.loop = true; this.el.playsInline = true; this.el.preload = 'auto'
    this.el.onerror = () => { if (this.current) this.failed.add(key(this.current)); this.set(null); this.repaint?.() }
    this.el.onloadeddata = () => this.repaint?.()
    if (!this.el.requestVideoFrameCallback) {
      this.el.onplaying = () => this.repaint?.()
      this.el.ontimeupdate = () => this.repaint?.()
    }
  }

  private nextFrame = () => {
    if (!this.current || !this.el.requestVideoFrameCallback) return
    this.callback = this.el.requestVideoFrameCallback(() => {
      this.callback = undefined
      this.repaint?.()
      this.nextFrame()
    })
  }

  get needsAnimation() {
    return this.current && !this.el.requestVideoFrameCallback && !this.el.paused && this.el.readyState >= 2
  }

  set(entry: Entry | null) {
    if (entry && (this.failed.has(key(entry)) || !browserPlayable(entry.name))) entry = null
    if ((!entry && !this.current) || (entry && this.current && key(entry) === key(this.current))) return
    if (this.callback !== undefined) {
      this.el.cancelVideoFrameCallback(this.callback)
      this.callback = undefined
    }
    this.current = entry
    if (entry) {
      this.el.src = this.source.contentUrl(entry)
      this.nextFrame()
      this.el.play().catch(() => {})
    }
    else { this.el.pause(); this.el.removeAttribute('src'); this.el.load() }
  }

  /** 当前是否可以画这个文件的视频帧 */
  ready(entry: Entry) { return !!this.current && key(this.current) === key(entry) && this.el.readyState >= 2 && this.el.videoWidth > 0 }
}
