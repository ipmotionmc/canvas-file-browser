import { randomUUID } from 'node:crypto'
import type { Dir, Dirent } from 'node:fs'
import { lstat, opendir } from 'node:fs/promises'

type Cursor = { dir: Dir; path: string; revision: string; idle?: NodeJS.Timeout }

async function identity(path: string) {
  const s = await lstat(path, { bigint: true })
  if (!s.isDirectory()) throw Error('Directory required')
  return [s.dev, s.ino, s.mtimeNs, s.ctimeNs].join('-')
}
function visible(entry: Dirent) {
  return !entry.name.startsWith('.') && !/[\\:\0]|[. ]$/.test(entry.name) &&
    (entry.isDirectory() || entry.isFile())
}

// Keep a bounded number of native directory handles per guest. A continuation
// is single-use. Changes invalidate it instead of silently skipping assets.
export class DirectoryPages {
  private cursors = new Map<string, Cursor>()
  private busy = 0
  private closed = false

  private release(key: string) {
    const cursor = this.cursors.get(key)
    if (!cursor) return
    this.cursors.delete(key)
    clearTimeout(cursor.idle)
    void cursor.dir.close().catch(() => {})
  }

  close() {
    this.closed = true
    for (const key of this.cursors.keys()) this.release(key)
  }

  async read(path: string, token: string | null) {
    if (this.closed || this.busy >= 4) return new Response(null, { status: 429 })
    this.busy++
    let cursor: Cursor | undefined
    try {
      const revision = await identity(path)
      if (token) {
        cursor = this.cursors.get(token)
        this.cursors.delete(token)
        clearTimeout(cursor?.idle)
        if (!cursor || cursor.path !== path || cursor.revision !== revision)
          return new Response(null, { status: 409 })
      } else cursor = { path, revision, dir: await opendir(path, { bufferSize: 256 }) }

      const items = []
      let next: string | null = null
      while (!this.closed && items.length < 256) {
        const entry = await cursor.dir.read()
        if (!entry) break
        if (visible(entry)) items.push({ name: entry.name, kind: entry.isDirectory() ? 'dir' : 'file' })
      }
      if (await identity(path) !== revision || this.closed) return new Response(null, { status: 409 })
      if (items.length === 256) {
        const oldest = this.cursors.keys().next().value
        if (this.cursors.size >= 4 && oldest) this.release(oldest)
        const key = randomUUID()
        cursor.idle = setTimeout(() => this.release(key), 60000)
        cursor.idle.unref()
        this.cursors.set(key, cursor)
        next = key
        cursor = undefined
      }
      return Response.json({ items, next, revision })
    } finally {
      this.busy--
      if (cursor) await cursor.dir.close().catch(() => {})
    }
  }
}
