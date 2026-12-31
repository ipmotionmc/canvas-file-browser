import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'

export interface Download {
  /** Path under the origin. */
  file: string
  size: number
  sha256: string
}
class Mismatch extends Error {}

/**
 * Downloads with the digest computed on the way. A dropped connection continues from where it stopped
 * (HTTP Range), a few times; a server that ignores the range starts the file over.
 * @param dropped the connection is gone and will be tried again
 */
export async function download(origin: string, pkg: Download, file: string, signal: AbortSignal, progress: (percent: number, received: number) => void, attempts = 5, dropped?: () => void) {
  const url = new URL(pkg.file, origin)
  let hash = createHash('sha256')
  let size = 0
  const handle = await fs.open(file, 'wx', 0o600)
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, {
          signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
          headers: size ? { Range: 'bytes=' + size + '-' } : {},
        })
        if (size && response.status !== 206) { hash = createHash('sha256'); size = 0; await handle.truncate(0) }
        if (!response.ok || !response.body) throw new Mismatch('下载失败（' + response.status + '）')
        if (size && !response.headers.get('content-range')?.startsWith('bytes ' + size + '-')) throw Error('Unexpected range')
        const reader = response.body.getReader()
        for (;;) {
          // A stalled connection is given up after a minute.
          let stall: NodeJS.Timeout | undefined
          const { value, done } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => { stall = setTimeout(() => reject(Error('网络中断')), 60_000) }),
          ]).finally(() => clearTimeout(stall))
          if (done) break
          if (size + value.byteLength > pkg.size) { await reader.cancel(); throw new Mismatch('下载内容与预期不符') }
          hash.update(value)
          await handle.write(value, 0, value.byteLength, size)
          size += value.byteLength
          progress(Math.floor(100 * size / pkg.size), size)
        }
        if (size === pkg.size) break
        throw Error('Connection closed early')
      } catch (error) {
        if (signal.aborted || error instanceof Mismatch || attempt >= attempts) {
          throw error instanceof Mismatch || signal.aborted ? error : Error('网络中断，请重试')
        }
        dropped?.()
        console.warn('[runtime] download interrupted at', size, 'bytes, continuing')
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 1000 * attempt)))
      }
    }
  } finally { await handle.close() }
  if (hash.digest('hex') !== pkg.sha256) throw Error('下载内容校验失败，请重试')
}
