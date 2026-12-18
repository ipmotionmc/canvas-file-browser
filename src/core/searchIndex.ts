import { entryRevision, isTextual, type Entry } from './types'
import { isSeed } from './seed'
import { isCsv } from './csvTable'
import {
  fold,
  fields,
  kinds,
  states,
  matchesFilters,
  matchDocument,
  type SearchDocument,
  type SearchOptions,
  type SearchPage,
  type SearchRequest,
} from './projectSearch'

export interface SearchSource {
  batches(path: string): AsyncIterable<SearchDocument[]> | Iterable<SearchDocument[]>
  read(entry: Entry, bytes: number): Promise<string> | string
}
const textBytes = 512 * 1024
const maxChars = 12 * 1024 * 1024
type Cursor = { owner: string; generator: AsyncGenerator<SearchPage>; touched: number }

// One pool per server / desktop host. No watchers and no background work after
// the caller stops requesting pages. A fresh scan revalidates file revisions.
export class SearchIndex {
  private cursors = new Map<string, Cursor>()
  private text = new Map<string, string>()
  private chars = 0
  private async body(owner: string, source: SearchSource, entry: Entry) {
    const key = JSON.stringify([owner, entryRevision(entry)])
    let text = this.text.get(key)
    if (text !== undefined) this.text.delete(key)
    else {
      const raw = await source.read(entry, textBytes)
      text = raw.includes('\0') ? '' : raw.normalize('NFC')
      this.chars += text.length
    }
    this.text.set(key, text)
    while (this.chars > maxChars || this.text.size > 8192) {
      const first = this.text.keys().next().value!
      this.chars -= this.text.get(first)!.length
      this.text.delete(first)
    }
    return text
  }
  async page(owner: string, request: SearchRequest, source: SearchSource): Promise<SearchPage> {
    const now = Date.now()
    for (const [key, c] of this.cursors) if (now - c.touched > 60000) this.cursors.delete(key)
    let cursor: Cursor
    if (!request || typeof request !== 'object') throw Error('搜索条件无效')
    if ('cursor' in request) {
      const existing = this.cursors.get(request.cursor)
      if (!existing || existing.owner !== owner) throw Error('搜索已过期')
      this.cursors.delete(request.cursor)
      if (request.cancel) return { hits: [], scanned: 0, unreadable: 0, truncated: 0 }
      cursor = existing
    } else {
      const { path, hidden, query, kind, state, field } = request
      if (
        typeof path !== 'string' ||
        !path ||
        typeof query !== 'string' ||
        query.length > 256 ||
        !fields.includes(field) ||
        !kinds.includes(kind) ||
        !states.includes(state) ||
        !Array.isArray(hidden) ||
        !hidden.every((v) => typeof v === 'string')
      )
        throw Error('搜索条件无效')
      cursor = { owner, touched: now, generator: this.scan(owner, request, source) }
    }
    const { value, done } = await cursor.generator.next()
    if (done) return { hits: [], scanned: 0, unreadable: 0, truncated: 0 }
    if (!value.cursor) return value
    cursor.touched = Date.now()
    this.cursors.set(value.cursor, cursor)
    if (this.cursors.size > 12) this.cursors.delete(this.cursors.keys().next().value!)
    return value
  }
  private async *scan(
    owner: string,
    options: SearchOptions,
    source: SearchSource
  ): AsyncGenerator<SearchPage> {
    const hidden = new Set(options.hidden)
    const query = fold(options.query.trim())
    const queue = [options.path]
    let page: SearchPage = { hits: [], scanned: 0, unreadable: 0, truncated: 0 }
    let started = performance.now(),
      steps = 0
    for (let i = 0; i < queue.length; i++) {
      if (i && performance.now() - started >= 75) {
        yield { ...page, cursor: crypto.randomUUID() }
        page = { ...page, hits: [] }
        started = performance.now()
        steps = 0
      }
      try {
        for await (const rows of source.batches(queue[i])) {
          for (const row of rows) {
            if (
              page.hits.length >= 80 ||
              ++steps >= 3000 ||
              (performance.now() - started >= 75 && steps > 1)
            ) {
              yield { ...page, cursor: crypto.randomUUID() }
              page = { ...page, hits: [] }
              started = performance.now()
              steps = 0
            }
            const e = row.entry
            if (e.name.startsWith('.') || (e.kind === 'dir' && hidden.has(e.name.normalize('NFC')))) continue
            if (e.kind === 'dir') queue.push(e.path)
            page.scanned++
            if (!matchesFilters(row, options)) continue
            let hit = matchDocument(row, options, query)
            if (
              !hit &&
              (options.field === 'all' || options.field === 'body') &&
              e.kind === 'file' &&
              !isSeed(e) &&
              (isTextual(e.fileType) || isCsv(e.name))
            ) {
              try {
                const text = await this.body(owner, source, e)
                if (e.size > textBytes) page.truncated++
                hit = matchDocument(row, options, query, text)
              } catch {
                page.unreadable++
              }
            }
            if (hit) page.hits.push(hit)
          }
        }
      } catch (error) {
        if (!i) throw error
        page.unreadable++
      }
    }
    yield page
  }
}
