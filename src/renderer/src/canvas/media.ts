import { browserPlayable, entryRevision, type Entry, type FileSource } from '@core/types'

// 画布用到的三类媒体：缩略图（LRU 1500）、放大后的原图（LRU 12）、悬停播放的视频（全局一个）

type Img = ImageBitmap | HTMLImageElement
const THUMB_SIZE = 320
const THUMB_CAP = 1500
const HIRES_CAP = 12
const CONCURRENCY = 6
const PREFETCH_LIMIT = CONCURRENCY - 2
const STALE_FRAMES = 45      // 请求后这么多帧没再被画到就放弃

const key = entryRevision

export class ThumbStore {
  private cache = new Map<string, Img>()
  private failed = new Set<string>()
  private queue = new Map<string, { entry: Entry; frame: number; background: boolean }>()
  private inFlight = new Set<string>()
  private waiters = new Map<string, ((image: Img | null) => void)[]>()
  private running = 0
  private generation = 0
  private disposed = false
  frame = 0

  constructor(private source: FileSource, private onReady?: (entry: Entry) => void) {}

  /** Opportunistic far-view reads must not flood or displace the foreground queue. */
  prefetch(entry: Entry) {
    if (this.disposed || this.queue.size >= CONCURRENCY * 2) return false
    const k = key(entry)
    if (this.cache.has(k) || this.failed.has(k) || this.inFlight.has(k) || this.queue.has(k)) return false
    this.queue.set(k, { entry, frame: this.frame, background: true })
    this.pump()
    return true
  }

  get size() { return this.cache.size }
  peek(entry: Entry) { return this.cache.get(key(entry)) ?? null }

  clear() {
    this.generation++
    this.cache.forEach(image => { if ('close' in image) image.close() })
    this.cache.clear(); this.failed.clear(); this.queue.clear(); this.inFlight.clear()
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
      this.get(entry)
    })))
  }

  /** 有就返回并刷新 LRU；没有就登记请求（按最近一次需要的帧号排优先级） */
  get(entry: Entry): Img | null {
    if (this.disposed) return null
    const k = key(entry)
    const hit = this.cache.get(k)
    if (hit) { this.cache.delete(k); this.cache.set(k, hit); return hit }
    if (!this.failed.has(k) && !this.inFlight.has(k)) { this.queue.set(k, { entry, frame: this.frame, background: false }); this.pump() }
    return null
  }

  private pump() {
    while (!this.disposed && this.running < CONCURRENCY && this.queue.size) {
      let best: string | null = null, bestFrame = -1, background = true
      for (const [k, v] of this.queue) {
        if (v.frame < this.frame - STALE_FRAMES && !this.waiters.has(k)) { this.queue.delete(k); continue }
        // Keep slots free for a zoom-in or hover. A real get() also upgrades
        // the matching queued preview without starting a duplicate decode.
        if (v.background && (!background || this.running >= PREFETCH_LIMIT)) continue
        if (v.background !== background || v.frame > bestFrame) {
          best = k
          bestFrame = v.frame
          background = v.background
        }
      }
      if (!best) return
      const { entry } = this.queue.get(best)!
      this.queue.delete(best)
      this.inFlight.add(best)
      this.running++
      const generation = this.generation
      this.load(entry).catch(() => null).then(img => {
        if (generation !== this.generation) { if (img && 'close' in img) img.close(); return }
        const k = key(entry)
        if (img) {
          this.cache.set(k, img)
          this.onReady?.(entry)
          while (this.cache.size > THUMB_CAP) {
            const [oldK, old] = this.cache.entries().next().value!
            this.cache.delete(oldK); if ('close' in old) old.close()
          }
        } else this.failed.add(k)
        this.waiters.get(k)?.forEach(resolve => resolve(img))
        this.waiters.delete(k)
      }).finally(() => {
        if (generation === this.generation) this.inFlight.delete(key(entry))
        this.running--; this.pump()
      })
    }
  }

  private async load(entry: Entry): Promise<Img | null> {
    try {
      const blob = await this.source.thumbnail(entry, THUMB_SIZE)
      if (blob) return await createImageBitmap(blob)
    } catch { /* 原生侧失败，走兜底 */ }
    if (!browserPlayable(entry.name)) return null
    const url = this.source.contentUrl(entry)
    try {
      if (entry.fileType === 'image') {
        const blob = await (await fetch(url)).blob()
        return await createImageBitmap(blob, { resizeWidth: THUMB_SIZE, resizeQuality: 'medium' })
      }
      if (entry.fileType === 'video') return await videoFrame(url)
    } catch { /* 解码失败 */ }
    return null
  }
}

/** 渲染进程兜底：用 <video> 抽一帧 */
function videoFrame(url: string): Promise<ImageBitmap | null> {
  return new Promise(resolve => {
    const v = document.createElement('video')
    v.muted = true; v.preload = 'auto'; v.src = url
    const done = (r: ImageBitmap | null) => { clearTimeout(timer); v.removeAttribute('src'); v.load(); resolve(r) }
    const timer = setTimeout(() => done(null), 8000)
    v.onerror = () => done(null)
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 0) * 0.1) }
    v.onseeked = () => {
      const w = THUMB_SIZE, h = Math.round(w * v.videoHeight / Math.max(1, v.videoWidth))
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

/** 放大到一定程度后换原图 */
export class HiresStore {
  private cache = new Map<string, HTMLImageElement>()
  private decoding = new WeakSet<HTMLImageElement>()
  private failed = new Set<string>()
  private disposed = false
  constructor(private source: FileSource) {}

  private release(image: HTMLImageElement) {
    image.onerror = null
    if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
    image.removeAttribute('src')
  }

  clear() {
    this.cache.forEach(image => this.release(image))
    this.cache.clear(); this.failed.clear()
  }

  dispose() { this.disposed = true; this.clear() }

  peek(entry: Entry) {
    const image = this.cache.get(key(entry))
    return image?.complete && image.naturalWidth && !this.decoding.has(image) ? image : null
  }

  get(entry: Entry): HTMLImageElement | null {
    if (this.disposed) return null
    const k = key(entry)
    const hit = this.cache.get(k)
    if (hit) { this.cache.delete(k); this.cache.set(k, hit); return this.peek(entry) }
    if (this.failed.has(k)) return null
    const img = new Image()
    img.decoding = 'async'
    const fail = () => {
      if (this.cache.get(k) !== img) return
      this.cache.delete(k); this.failed.add(k); this.release(img)
    }
    img.onerror = fail
    this.cache.set(k, img)
    largeImageUrl(this.source, entry).then(url => {
      // An evicted/replaced request may still finish. It no longer owns a cache slot.
      if (this.cache.get(k) !== img) { if (url?.startsWith('blob:')) URL.revokeObjectURL(url); return }
      if (!url) return fail()
      img.src = url
      if (img.decode) {
        this.decoding.add(img)
        img.decode().then(() => this.decoding.delete(img), fail)
      }
    }, fail)
    while (this.cache.size > HIRES_CAP) {
      const [oldK, old] = this.cache.entries().next().value!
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

  constructor(private source: FileSource) {
    this.el.muted = true; this.el.loop = true; this.el.playsInline = true; this.el.preload = 'auto'
    this.el.onerror = () => { if (this.current) this.failed.add(key(this.current)); this.set(null) }
  }

  set(entry: Entry | null) {
    if (entry && (this.failed.has(key(entry)) || !browserPlayable(entry.name))) entry = null
    if ((!entry && !this.current) || (entry && this.current && key(entry) === key(this.current))) return
    this.current = entry
    if (entry) { this.el.src = this.source.contentUrl(entry); this.el.play().catch(() => {}) }
    else { this.el.pause(); this.el.removeAttribute('src'); this.el.load() }
  }

  /** 当前是否可以画这个文件的视频帧 */
  ready(entry: Entry) { return !!this.current && key(this.current) === key(entry) && this.el.readyState >= 2 && this.el.videoWidth > 0 }
}
