import type { DirectoryChunk } from '@core/cloud'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setImmediate } from 'node:timers/promises'
import { constants, createGzip } from 'node:zlib'
import type { Storage } from './storage'

// One round trip even for a large canvas. Yield between SQLite pages, respect
// backpressure and stop reading as soon as the browser abandons this view.
export async function streamDirectory(store: Storage, path: string, req: IncomingMessage, res: ServerResponse) {
  const first = store.listPage(path)
  async function* pages() {
    let page = first
    while (!res.destroyed) {
      const chunk: DirectoryChunk = {
        path, total: page.total, more: !!page.next, stale: page.stale,
        items: page.items.map(e => e.kind === 'file' && !e.seed && !e.generationRefs
          ? [e.id, e.name, e.mtime, e.size, e.fileType] : e),
      }
      yield JSON.stringify(chunk) + '\n'
      if (!page.next) return
      await setImmediate()
      if (res.destroyed) return
      page = store.listPage(path, page.next)
    }
  }
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
  res.setHeader('Vary', 'Accept-Encoding')
  const body = Readable.from(pages())
  const gzip = req.headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip')
  if (first.total > 100 && gzip) {
    res.setHeader('Content-Encoding', 'gzip')
    await pipeline(body, createGzip({ level: 1, flush: constants.Z_SYNC_FLUSH }), res)
  } else await pipeline(body, res)
}
