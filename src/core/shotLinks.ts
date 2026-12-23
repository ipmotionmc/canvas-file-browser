import type { Entry } from './types'
import { shotHeader } from './shotDraft'
import type { ShotLink } from './seed'
import type { CsvColumn } from './csvTable'

// Always build from the full source, before display sorting, filtering or pagination.
export function shotIndex(columns: CsvColumn[], rows: string[][], revision?: string) {
  const ids = columns.filter((c) => shotHeader.test(c.name.trim()))
  const key = (row: string[]) => ids.map((c) => row[c.index]?.trim()).find(Boolean)
  const unique = new Map<string, number>()
  if (ids.length)
    rows.forEach((cells, i) => {
      const id = key(cells)
      if (id) unique.set(id, unique.has(id) ? -1 : i)
    })
  return {
    link(entry: Pick<Entry, 'id' | 'name'>, row: number): ShotLink | undefined {
      const shot = key(rows[row])
      const table = { table: entry.name, tableId: entry.id }
      if (shot && shot.length <= 255 && unique.get(shot) === row) return { ...table, shot }
      return revision ? { ...table, row, revision } : undefined
    },
    materials(entry: Pick<Entry, 'id' | 'name'>, picks: { row: number; column: number }[]): ShotLink | undefined {
      if (!revision || !picks.length || picks.length > 200) return undefined
      return { table: entry.name, tableId: entry.id, revision, cells: picks.map((p) => [p.row, p.column]) }
    },
    resolve(link: ShotLink) {
      if ('shot' in link) return [unique.get(link.shot) ?? -1].filter((i) => i >= 0)
      if ('cells' in link)
        return link.revision === revision && link.cells.every(([r, c]) => r < rows.length && c < columns.length)
          ? [...new Set(link.cells.map(([r]) => r))]
          : []
      return link.revision === revision && link.row < rows.length ? [link.row] : []
    },
  }
}

export function tableLookup(entries: Entry[]) {
  const tables = entries.filter((e) => e.kind === 'file' && /\.(csv|tsv)$/i.test(e.name))
  const byId = new Map(tables.map((e) => [e.id, e]))
  const byName = new Map(tables.map((e) => [e.name, e]))
  // A rename can preserve the file id, while an atomic save can replace it.
  return (link: ShotLink) => (link.tableId && byId.get(link.tableId)) || byName.get(link.table)
}

export type ShotVersion = { seed: Entry; result?: Entry }
export function shotVersions(entry: Entry, siblings: Entry[], index: ReturnType<typeof shotIndex>) {
  const find = tableLookup(siblings)
  const files = new Map(siblings.map((e) => [e.name, e]))
  const versions = new Map<number, ShotVersion[]>()
  let detached = 0
  for (const seed of siblings) {
    const card = seed.seed,
      link = card?.tableSource
    if (!link || find(link)?.path !== entry.path) continue
    const rows = index.resolve(link)
    if (!rows.length) {
      detached++
      continue
    }
    // Only trust an output verified by the archive, never an outputName guess.
    const file = card.result && files.get(card.result)
    const result = file && file.kind === 'file' && file.fileType === card.kind ? file : undefined
    for (const row of rows) {
      const list = versions.get(row) ?? []
      list.push({ seed, result })
      versions.set(row, list)
    }
  }
  for (const list of versions.values())
    list.sort(
      (a, b) => b.seed.mtime - a.seed.mtime || b.seed.name.localeCompare(a.seed.name, 'zh-CN', { numeric: true })
    )
  return { versions, detached }
}
