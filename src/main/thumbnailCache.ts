import { thumbnailEdge } from '@core/thumbnail'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'

// 缩略图缓存在 userData/thumbs，客户端和本机浏览器版共用同一份。
const MAX_CONCURRENT = 4
type Render = (path: string, file: string, size: number, fileType: string) => Promise<Buffer | null>

export function thumbnailCache(directory: () => string, render: Render) {
  let running = 0, ready: Promise<string> | undefined
  const waiters: (() => void)[] = []
  const inflight = new Map<string, Promise<Buffer | null>>()
  async function slot<T>(fn: () => Promise<T>): Promise<T> {
    if (running >= MAX_CONCURRENT) await new Promise<void>(r => waiters.push(r))
    running++
    try { return await fn() } finally { running--; waiters.shift()?.() }
  }
  async function generate(key: string, path: string, size: number, fileType: string) {
    const dir = await (ready ??= fs.mkdir(directory(), { recursive: true }).then(directory))
    const file = join(dir, key + '.jpg')
    try { return await fs.readFile(file) } catch { /* 未缓存 */ }
    return slot(() => render(path, file, size, fileType))
  }
  return (path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string): Promise<Buffer | null> => {
    size = thumbnailEdge(size)
    const key = createHash('sha1').update(JSON.stringify([id, path, mtime, fileSize, size])).digest('hex')
    let p = inflight.get(key)
    if (!p) {
      p = generate(key, path, size, fileType).finally(() => inflight.delete(key))
      inflight.set(key, p)
    }
    return p
  }
}

/** macOS 自带的 sips 能解 HEIC/TIFF/RAW 等，转成 JPEG 直接写进缓存 */
export function sips(src: string, out: string, size: number): Promise<boolean> {
  return new Promise(resolve => {
    execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', String(size), src, '--out', out], { timeout: 20000 },
      err => resolve(!err))
  })
}
