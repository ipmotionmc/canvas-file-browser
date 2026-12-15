import { isCsv } from './csvTable'
import { isSeed, projectSeeds, type Seed, type SeedCard } from './seed'
import type { Entry } from './types'

export const fields = ['all', 'name', 'body', 'prompt', 'reference'] as const
export const kinds = ['all', 'dir', 'image', 'video', 'audio', 'table', 'text', 'seed'] as const
export const states = ['all', 'draft', 'running', 'completed', 'failed'] as const
export interface SearchOptions {
  path: string
  hidden: string[]
  query: string
  field: (typeof fields)[number]
  kind: (typeof kinds)[number]
  state: (typeof states)[number]
}
export type SearchRequest = SearchOptions | { cursor: string; cancel?: boolean }
type Field = Exclude<SearchOptions['field'], 'all'>
export type SearchHit = {
  item: Pick<Entry, 'name' | 'path' | 'kind' | 'fileType'>
  seed: boolean
  state?: SeedCard['state']
  field: Field
  snippet?: string
}
export interface SearchPage {
  hits: SearchHit[]
  cursor?: string
  scanned: number
  unreadable: number
  truncated: number
}
export type Recipe = Pick<Seed, 'prompt' | 'references'>
export type SearchDocument = { entry: Entry; recipes?: Recipe[]; state?: SeedCard['state'] }

// Project the same seed/result pair as the canvas. A label, prompt or reference
// can match the original seed even when only its output is drawn.
export function searchDocuments(entries: Entry[], recipes: Map<string, Recipe[]>) {
  const cards = new Map(entries.filter((e) => e.seed).map((e) => [e.path, e.seed!]))
  return projectSeeds(entries).map((entry): SearchDocument => {
    const card = entry.seedSlot ? cards.get(entry.seedSlot.path) : entry.seed
    const metadata = recipes.get(entry.path) ?? recipes.get(entry.seedSlot?.path ?? '')
    return { entry, recipes: metadata, state: card?.state ?? (metadata?.length ? 'succeeded' : undefined) }
  })
}
export function matchesFilters({ entry: e, state }: SearchDocument, filter: SearchOptions) {
  const kind =
    e.kind === 'dir'
      ? 'dir'
      : isCsv(e.name)
        ? 'table'
        : (e.seed?.kind ?? (e.fileType === 'code' ? 'text' : e.fileType))
  if (filter.kind === 'seed' ? !isSeed(e) : filter.kind !== 'all' && kind !== filter.kind) return false
  switch (filter.state) {
    case 'running':
      return state === 'running' || state === 'submitted' || state === 'preparing'
    case 'completed':
      return state === 'succeeded' || state === 'linked'
    case 'failed':
      return state === 'failed' || state === 'interrupted' || state === 'invalid'
    case 'draft':
      return state === 'draft'
    default:
      return true
  }
}

export const fold = (s: string) => s.normalize('NFC').toLowerCase()
export function matchDocument(
  doc: SearchDocument,
  options: SearchOptions,
  query: string,
  body?: string
): SearchHit | undefined {
  const { name, path, kind, fileType, seedSlot } = doc.entry
  const hit = (field: Field, snippet?: string): SearchHit => ({
    item: { name, path, kind, fileType },
    field,
    seed: isSeed(doc.entry),
    state: doc.state,
    snippet,
  })
  const use = (field: Field) => options.field === 'all' || options.field === field
  const find = (text: string, field: Field) => {
    const start = fold(text).indexOf(query)
    if (start < 0) return
    const from = Math.max(0, start - 32),
      to = start + Math.max(query.length, 76)
    return hit(
      field,
      (from ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (text.length > to ? '…' : '')
    )
  }
  if (use('name')) {
    if (fold(name).includes(query)) return hit('name')
    if (seedSlot && fold(seedSlot.name).includes(query)) return hit('name', seedSlot.name)
  }
  for (const recipe of doc.recipes ?? []) {
    if (use('prompt')) {
      const result = find(recipe.prompt, 'prompt')
      if (result) return result
    }
    if (use('reference'))
      for (const ref of recipe.references) {
        const result = find(ref.path, 'reference')
        if (result) return result
      }
  }
  if (use('reference'))
    for (const ref of doc.entry.generationRefs ?? []) {
      const result = find(ref.path, 'reference')
      if (result) return result
    }
  if (body && use('body')) return find(body, 'body')
}
