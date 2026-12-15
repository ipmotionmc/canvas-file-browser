import type { Entry, DirectoryUpdate } from './types'
import { isSeed } from './seed'
import { LAYOUT_FILE } from './directoryLayout'

export const changeLimit = 64

export const compareNames = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare

// Branch colors and fallback layout depend on the same stable listing order.
export function compareEntries(a: Entry, b: Entry) {
  return a.kind === b.kind ? compareNames(a.name, b.name) : a.kind === 'dir' ? -1 : 1
}

// Use this only for very large flat listings. Folders, hard links and seed
// projections depend on metadata beyond the modified entry itself.
export function indexFiles(entries: Entry[]) {
  if (entries.length < 512) return
  const ids = new Set<string>()
  const files = new Map<string, Entry>()
  for (const e of entries) {
    if (e.kind !== 'file' || isSeed(e) || e.name === LAYOUT_FILE || ids.has(e.id)) return
    ids.add(e.id)
    files.set(e.name, e)
  }
  return files
}

/** Native notifications may report only one side of a rename. Membership
 * always comes from a fresh directory read; unknown names force a full list. */
export function mergeListing(prior: Map<string, Entry>, update: DirectoryUpdate) {
  const edits = new Map(update.changed.map(e => [e.name, e]))
  const result: Entry[] = []
  for (const name of update.names) {
    const e = edits.get(name) ?? prior.get(name)
    if (!e || e.kind !== 'file' || isSeed(e) || name === LAYOUT_FILE) return
    result.push(e)
  }
  return result
}
