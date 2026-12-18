import { createReadStream } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { Readable } from 'node:stream'

/** Bounded reads for project and private history media, including seek and suffix ranges. */
export function streamFile(req: Request, path: string | FileHandle, type: string, size: number) {
  const close = () => { if (typeof path !== 'string') void path.close().catch(() => {}) }
  const range = req.headers.get('range')
  const headers = new Headers({
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length',
    'Cache-Control': 'no-store',
  })
  let start = 0,
    end = size - 1
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (m) {
      start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
      if (m[1] && m[2]) end = Math.min(end, Number(m[2]))
    }
    if (!m || (!m[1] && !m[2]) || !Number.isSafeInteger(start) || start > end) {
      close()
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  headers.set('Content-Length', String(end - start + 1))
  if (req.method === 'HEAD' || !size) close()
  const options = { start, end, signal: req.signal }
  const body =
    req.method === 'HEAD' || !size
      ? null
      : (Readable.toWeb(typeof path === 'string' ? createReadStream(path, options) : path.createReadStream(options), {
          strategy: { highWaterMark: 512 * 1024, size: (chunk) => chunk.byteLength },
        }) as ReadableStream)
  return new Response(body, { status: range ? 206 : 200, headers })
}
