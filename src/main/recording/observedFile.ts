import { createHash } from 'node:crypto'
import { constants, promises as fs, type Stats } from 'node:fs'
import { basename, extname } from 'node:path'
import { fileTypeOf } from '@core/types'
import type { ReplayResource, UnavailableFile } from '@core/operations'
import { stamp, type MediaStore } from './mediaStore'
import {
  MAX_MEDIA_FILE_BYTES,
  MAX_MEDIA_TAKE_BYTES,
  MEDIA_THRESHOLD,
  canDetach,
  MAX_REPLAY_RESOURCE_BYTES,
  MAX_REPLAY_TOTAL_BYTES,
} from '@core/replay/limits'

export interface FileState {
  stamp?: string
  id: string
  hash?: string
  kind: 'file' | 'directory'
  inode: string
}
export { stamp }
const mimeTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
}
// Config, environment and log files outside this list do not become embedded text.
const text = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.srt',
  '.vtt',
  '.svg',
])
export const captureMime = (name: string) => {
  const ext = extname(name).toLowerCase()
  return (
    mimeTypes[ext] ??
    (ext === '.json'
      ? 'application/json'
      : text.has(ext) || fileTypeOf(name) === 'code'
        ? 'text/plain'
        : null)
  )
}
type Result = { resourceId: string; unavailable?: UnavailableFile; hash?: string }
/** Bound I/O as well as stored bytes. Reserve space for results after the initial snapshot. */
export class CaptureResources {
  private bytes = 0
  private mediaBytes = 0
  private count = 0
  constructor(
    private resources: Record<string, ReplayResource>,
    private store?: MediaStore
  ) {
    for (const r of Object.values(resources)) {
      if (r.encoding === 'external') this.mediaBytes += r.size
      else this.bytes += r.size
      this.count++
    }
  }
  async capture(path: string, stat: Stats, mode: 'initial' | 'update' | 'manual'): Promise<Result | null> {
    const skipped = (reason: UnavailableFile['reason']): Result => ({
      resourceId: '',
      unavailable: { reason, size: stat.size },
    })
    const mime = captureMime(basename(path))
    if (!mime) return skipped('format')
    const binary = !mime.startsWith('text/') && mime !== 'application/json'
    const limit = mode === 'initial' ? 40 * 1024 * 1024 : MAX_REPLAY_TOTAL_BYTES
    const maxCount = mode === 'initial' ? 400 : 500
    const detach =
      this.store &&
      canDetach(mime) &&
      stat.size > 0 &&
      (stat.size >= MEDIA_THRESHOLD || this.bytes + stat.size > limit)
    if (
      stat.size > (detach ? MAX_MEDIA_FILE_BYTES : MAX_REPLAY_RESOURCE_BYTES) ||
      (mode !== 'manual' && !binary && stat.size > 1024 * 1024)
    )
      return skipped('size')
    if (
      detach &&
      (this.mediaBytes + stat.size > (mode === 'initial' ? MAX_MEDIA_TAKE_BYTES / 2 : MAX_MEDIA_TAKE_BYTES) ||
        this.count >= maxCount)
    )
      return skipped('budget')
    if (mode === 'initial' && !detach && (this.bytes + stat.size > limit || this.count >= maxCount))
      return skipped('budget')
    try {
      const handle = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      let bytes: Buffer
      try {
        const opened = await handle.stat()
        if (!opened.isFile() || stamp(opened) !== stamp(stat)) return null
        if (detach) {
          const resource = await this.store!.save(handle, stat, mime, path)
          if (!resource) return null
          if (!this.resources[resource.id]) {
            this.resources[resource.id] = resource
            this.mediaBytes += stat.size
            this.count++
          }
          return { resourceId: resource.id, hash: resource.sha256 }
        }
        bytes = Buffer.allocUnsafe(stat.size)
        let n = 0
        while (n < bytes.length) {
          const { bytesRead } = await handle.read(bytes, n, bytes.length - n, n)
          if (!bytesRead) return null
          n += bytesRead
        }
        if (stamp(await handle.stat()) !== stamp(stat)) return null
      } finally {
        await handle.close()
      }
      const hash = createHash('sha256').update(bytes).digest('hex')
      const id = 'sha256:' + hash
      if (!this.resources[id]) {
        if (this.bytes + bytes.length > limit || this.count >= maxCount) return skipped('budget')
        const encoding = binary || !Buffer.from(bytes.toString('utf8')).equals(bytes) ? 'base64' : 'utf8'
        this.resources[id] = {
          id,
          sha256: hash,
          mime,
          size: bytes.length,
          encoding,
          data: bytes.toString(encoding),
        }
        this.bytes += bytes.length
        this.count++
      }
      return { resourceId: id, hash }
    } catch (error) {
      if (mode === 'manual' && (!detach || (error as NodeJS.ErrnoException).code === 'ENOENT')) throw error
      return skipped('unreadable')
    }
  }
}
