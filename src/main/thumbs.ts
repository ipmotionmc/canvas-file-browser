import { thumbnailEdge } from '@core/thumbnail'
import { app, nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'

// 缩略图：原生侧生成，缓存到 userData/thumbs。
// macOS / Windows 走系统缩略图（QuickLook / Shell），图片视频都能出；其他平台只处理图片，视频交给渲染进程兜底。
// TODO: 按设计挪到 utility process，换 sharp + ffmpeg

const MAX_CONCURRENT = 4
const QL_MAX = 1024          // QuickLook 超过这个尺寸会退化成通用图标
let running = 0
const waiters: (() => void)[] = []
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>(r => waiters.push(r))
  running++
  try { return await fn() } finally { running--; waiters.shift()?.() }
}

let cacheDir: string | null = null
async function dir() {
  if (!cacheDir) { cacheDir = join(app.getPath('userData'), 'thumbs'); await fs.mkdir(cacheDir, { recursive: true }) }
  return cacheDir
}

const inflight = new Map<string, Promise<Buffer | null>>()

export function thumbnail(path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string): Promise<Buffer | null> {
  size = thumbnailEdge(size)
  const key = createHash('sha1').update(JSON.stringify([id, path, mtime, fileSize, size])).digest('hex')
  let p = inflight.get(key)
  if (!p) {
    p = generate(key, path, size, fileType).finally(() => inflight.delete(key))
    inflight.set(key, p)
  }
  return p
}

async function generate(key: string, path: string, size: number, fileType: string): Promise<Buffer | null> {
  const file = join(await dir(), key + '.jpg')
  try { return await fs.readFile(file) } catch { /* 未缓存 */ }
  return slot(async () => {
    let img: Electron.NativeImage | null = null
    const sys = process.platform === 'darwin' || process.platform === 'win32'
    // macOS 大图优先在独立进程缩放，避免在 Electron 主线程同步解码。
    const decodeFirst = fileType === 'image' && (size > QL_MAX || !sys)
    try {
      if (decodeFirst && process.platform === 'darwin' && await sips(path, file, size))
        return fs.readFile(file)
      if (decodeFirst) img = decodeImage(path, size)
      if ((!img || img.isEmpty()) && sys) {
        const s = Math.min(size, QL_MAX)
        img = await nativeImage.createThumbnailFromPath(path, { width: s, height: s })
      }
    } catch { img = null }
    if (!img || img.isEmpty()) return null
    const buf = img.toJPEG(82)
    fs.writeFile(file, buf).catch(() => {})
    return buf
  })
}

function decodeImage(path: string, size: number): Electron.NativeImage | null {
  const full = nativeImage.createFromPath(path)
  if (full.isEmpty()) return null
  const { width, height } = full.getSize()
  if (Math.max(width, height) <= size) return full
  return full.resize(width >= height ? { width: size, quality: 'good' } : { height: size, quality: 'good' })
}

/** macOS 自带的 sips 能解 HEIC/TIFF/RAW 等，转成 JPEG 直接写进缓存 */
function sips(src: string, out: string, size: number): Promise<boolean> {
  return new Promise(resolve => {
    execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', String(size), src, '--out', out], { timeout: 20000 },
      err => resolve(!err))
  })
}
