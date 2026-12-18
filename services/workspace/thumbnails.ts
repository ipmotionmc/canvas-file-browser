import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Entry } from '@core/types'
import { thumbnailEdges, type ThumbnailEdge } from '@core/thumbnail'
import { binary, runBinary } from '../../src/main/media/ffmpeg'
import type { Storage } from './storage'
import { ThumbnailCache } from './thumbnailCache'

const formats = 'jpeg_pipe,png_pipe,webp_pipe,bmp_pipe,tiff_pipe,gif,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi'
const concurrency = 2

// Decode once for all smaller levels. In particular, opening a gallery after
// viewing an overview must not fetch an entire video from object storage again.
async function render(store: Storage, entry: Entry, edge: ThumbnailEdge, signal: AbortSignal) {
  const ffmpeg = await binary('ffmpeg')
  const folder = await mkdtemp(join(tmpdir(), 'workspace-preview-'))
  const levels = thumbnailEdges.filter(n => n <= Math.max(edge, 768))
  try {
    const input = join(folder, 'media')
    const source = await store.objectStream(entry, 0, entry.size - 1, signal) ?? store.inlineChunks(entry)
    await pipeline(source, createWriteStream(input, { flags: 'wx', mode: 0o600 }), { signal })
    const args = [
      '-nostdin', '-loglevel','error', '-max_alloc','268435456', '-max_pixels','67108864',
      '-threads','1', '-filter_threads','1', '-protocol_whitelist','file', '-format_whitelist',formats,
      '-i',input,
    ]
    for (const size of levels) {
      const filter = `scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease,setsar=1`
      args.push('-map','0:v:0','-an','-sn','-dn','-frames:v','1','-vf',filter,
        '-threads','1','-c:v','mjpeg','-q:v','4','-f','image2','-update','1',join(folder,size+'.jpg'))
    }
    await runBinary(ffmpeg, args, signal, 15000)
    return await Promise.all(levels.map(async size => ({ size, data: await readFile(join(folder,size+'.jpg')) })))
  } finally { await rm(folder, {recursive:true,force:true}) }
}

export class WorkspaceThumbnails {
  private cache: ThumbnailCache
  private pending = new Map<string, Promise<void>>()
  private failed = new Map<string, number>()
  private running = 0
  private waiting: (() => void)[] = []
  private stop = new AbortController()

  constructor(file: string) {
    try {
      this.cache = new ThumbnailCache(file === ':memory:' ? file : file + '.thumbs.sqlite')
    } catch {
      console.warn('预览缓存不可用，已切换为临时内存缓存')
      this.cache = new ThumbnailCache(':memory:', 32 * 1024 ** 2)
    }
  }

  private async generate(store: Storage, entry: Entry, key: string, edge: ThumbnailEdge) {
    if (this.running >= concurrency) await new Promise<void>(resolve => this.waiting.push(resolve))
    this.running++
    try {
      if (this.stop.signal.aborted) return
      const deadline = AbortSignal.any([this.stop.signal, AbortSignal.timeout(45000)])
      const outputs = await render(store, entry, edge, deadline)
      this.cache.write(outputs.map(({ size, data }) => ({ key: key + size, data })))
    } catch {
      if (this.failed.size >= 1024) this.failed.delete(this.failed.keys().next().value!)
      this.failed.set(key, Date.now() + 30000)
    } finally {
      this.running--
      this.waiting.shift()?.()
    }
  }

  async get(store: Storage, tenant: string, entry: Entry, edge: ThumbnailEdge) {
    if (!entry.size || !['image','video'].includes(entry.fileType ?? '')) return null
    if (entry.fileType === 'video' && edge === 2048) edge = 768
    const key = createHash('sha256').update(JSON.stringify(
      ['v1', tenant, entry.id, entry.mtime, entry.size, entry.fileType]
    )).digest('hex')
    // A concurrent overview may finish before a 2048px request. Only the
    // latter needs a second decode, and all waiting high-res callers share it.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.stop.signal.aborted) return null
      const hit = this.cache.get(key + edge)
      if (hit) return hit
      if ((this.failed.get(key) ?? 0) > Date.now()) return null
      let task = this.pending.get(key)
      if (!task) {
        if (this.pending.size >= 48) return 'busy' as const
        task = this.generate(store, entry, key, edge).finally(() => this.pending.delete(key))
        this.pending.set(key, task)
      }
      await task
    }
    return this.cache.get(key + edge)
  }

  async close() {
    this.stop.abort()
    await Promise.allSettled(this.pending.values())
    this.cache.close()
  }
}
