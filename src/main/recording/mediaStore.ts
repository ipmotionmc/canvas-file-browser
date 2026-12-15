import { createHash, randomUUID } from 'node:crypto'
import { constants, promises as fs, type Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReplayResource } from '@core/operations'
import { mediaPath } from '@core/replay/limits'

export const stamp = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':')

async function mediaDirectory(directory: string, create: boolean) {
  const dir = join(directory, 'replay-media')
  if (create) await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await fs.lstat(dir)).isDirectory()) throw Error('回放素材目录无效')
  return dir
}

// Read exactly the snapshotted length, even if the encoder is still appending.
// Avoid a full-file Buffer, unbounded stream queues, or following a swapped symlink.
async function digest(file: FileHandle, size: number, dest?: FileHandle) {
  const hash = createHash('sha256')
  const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, size))
  for (let pos = 0; pos < size;) {
    const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, size - pos), pos)
    if (!bytesRead) return null
    const bytes = chunk.subarray(0, bytesRead)
    hash.update(bytes)
    if (dest) await dest.writeFile(bytes)
    pos += bytesRead
  }
  return hash.digest('hex')
}

export async function verifyMedia(directory: string, resource: ReplayResource) {
  await mediaDirectory(directory, false)
  const path = join(directory, mediaPath(resource))
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (
      !stat.isFile() ||
      stat.size !== resource.size ||
      (await digest(file, stat.size)) !== resource.sha256 ||
      stamp(await file.stat()) !== stamp(stat)
    )
      throw Error('回放素材校验失败 ' + resource.sha256)
  } finally {
    await file.close()
  }
}

export class MediaStore {
  private cache = new Map<string, ReplayResource>()
  constructor(readonly directory: string) {}
  async save(source: FileHandle, stat: Stats, mime: string, path: string): Promise<ReplayResource | null> {
    const dir = await mediaDirectory(this.directory, true)
    const token = mime + ':' + stamp(stat)
    const cached = this.cache.get(token)
    if (cached) {
      const archived = await fs.lstat(join(this.directory, mediaPath(cached))).catch(() => null)
      if (archived?.isFile() && archived.size === stat.size) return cached
    }
    const disk = await fs.statfs(dir)
    if (disk.bavail * disk.bsize < stat.size + 512 * 1024 ** 2)
      throw Error('磁盘剩余空间不足，已跳过回放素材')
    const temp = join(dir, '.' + randomUUID() + '.tmp')
    const file = await fs.open(temp, 'wx', 0o600)
    try {
      const sha256 = await digest(source, stat.size, file).finally(() => file.close())
      if (
        !sha256 ||
        stamp(await source.stat()) !== stamp(stat) ||
        stamp(await fs.lstat(path)) !== stamp(stat)
      )
        return null
      const res: ReplayResource = {
        id: 'sha256:' + sha256,
        sha256,
        mime,
        size: stat.size,
        encoding: 'external',
        data: '',
      }
      const target = join(this.directory, mediaPath(res))
      // A new inode is essential. Never hard-link the mutable project original.
      const existing = await fs.lstat(target).catch(() => null)
      if (!existing?.isFile() || existing.size !== res.size) await fs.rename(temp, target)
      if (this.cache.size >= 2000) this.cache.clear()
      this.cache.set(token, res)
      return res
    } finally {
      await fs.unlink(temp).catch(() => {})
    }
  }
}

/** Import or export an explicit list, never the other takes in the same directory. */
export async function copyMedia(source: string, dest: string, resource: ReplayResource) {
  if (source === dest) return verifyMedia(source, resource)
  const dir = await mediaDirectory(dest, true)
  await mediaDirectory(source, false)
  const name = mediaPath(resource)
  const target = join(dest, name)
  const input = join(source, name)
  const stat = await fs.lstat(input)
  if (!stat.isFile() || stat.size !== resource.size) throw Error('回放素材缺失或大小不符 ' + name)
  if (await fs.lstat(target).catch(() => null)) {
    await verifyMedia(source, resource)
    return verifyMedia(dest, resource)
  }
  const temp = join(dir, '.' + randomUUID() + '.tmp')
  try {
    await fs.copyFile(input, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    await fs.chmod(temp, 0o600)
    const file = await fs.open(temp, 'r')
    const hash = await digest(file, stat.size).finally(() => file.close())
    if (hash !== resource.sha256 || (await fs.stat(temp)).size !== stat.size)
      throw Error('回放素材校验失败 ' + name)
    await fs.rename(temp, target)
  } finally {
    await fs.unlink(temp).catch(() => {})
  }
}
