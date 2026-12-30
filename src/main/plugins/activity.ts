import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { PluginActivity, PluginActivityKind } from '@core/plugins'
import { atomicFile } from '../projectStorage'

const KEEP = 500, TOGETHER = 60_000, PER_SECOND = 40
const saved = z.array(z.object({
  id: z.number(), at: z.number(), kind: z.enum(['open', 'close', 'call', 'write', 'log', 'error', 'start', 'stop', 'allow']), text: z.string(),
  n: z.number().optional(), ms: z.number().optional(), phone: z.literal(true).optional(),
}))
interface Book { list: PluginActivity[]; read: Promise<void>; next: number; save?: NodeJS.Timeout; second: number; count: number }

/**
 * What each plugin did, newest last. Plugins write here only through the host and cannot reach the files, so one
 * cannot tidy up after itself. Everything stays on this computer.
 */
export class PluginActivities {
  private books = new Map<string, Book>()
  constructor(private dir: string, private changed: (key: string) => void) {}
  private file(key: string) { return join(this.dir, key.replace(/[^a-z0-9-]/g, '-') + '.json') }
  private book(key: string) {
    const known = this.books.get(key)
    if (known) return known
    const book: Book = { list: [], next: 1, second: 0, count: 0, read: Promise.resolve() }
    book.read = fs.readFile(this.file(key), 'utf8').then((text) => {
      // Something may have happened before the earlier lines were there.
      const old = saved.parse(JSON.parse(text)), from = (old.at(-1)?.id ?? 0)
      for (const line of book.list) line.id += from
      book.list.unshift(...old)
      book.next += from
    }).catch(() => { /* The first time, or not readable: it starts over. */ })
    this.books.set(key, book)
    return book
  }
  note(key: string, kind: PluginActivityKind, text: string, more: { ms?: number; phone?: boolean } = {}) {
    const book = this.book(key), at = Date.now(), second = Math.floor(at / 1000)
    if (book.second !== second) { book.second = second; book.count = 0 }
    // A plugin that prints without end must not keep the client busy.
    if (++book.count > PER_SECOND) { if (book.count > PER_SECOND + 1) return; kind = 'error'; text = '记录太多，这一秒里的其余内容已省略'; more = {} }
    text = text.slice(0, 2000)
    // Asking for the same thing again and again is one line. What was printed keeps its order.
    const near = book.list.slice(kind === 'call' || kind === 'write' ? -8 : -1).reverse().find((l) => l.kind === kind && l.text === text && !!l.phone === !!more.phone && at - l.at < TOGETHER)
    if (near) { near.n = (near.n ?? 1) + 1; near.at = at; if (more.ms !== undefined) near.ms = more.ms }
    else book.list.push({ id: book.next++, at, kind, text, ...(more.ms !== undefined && { ms: more.ms }), ...(more.phone && { phone: true as const }) })
    book.list.splice(0, Math.max(0, book.list.length - KEEP))
    book.save ??= setTimeout(() => void this.save(key, book), 1500)
    this.changed(key)
  }
  private async save(key: string, book: Book) {
    clearTimeout(book.save)
    book.save = undefined
    await book.read
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 }).then(() => atomicFile(this.file(key), JSON.stringify(book.list))).catch((error) => console.warn('Plugin activity was not saved', error))
  }
  async list(key: string): Promise<PluginActivity[]> {
    const book = this.book(key)
    await book.read
    return book.list
  }
  async clear(key: string) {
    const book = this.book(key)
    await book.read
    book.list.length = 0
    await this.save(key, book)
    this.changed(key)
  }
  flush() { return Promise.all([...this.books].filter(([, book]) => book.save).map(([key, book]) => this.save(key, book))) }
}
