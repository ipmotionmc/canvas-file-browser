import type { FileType } from '@core/types'

/** How 一键整理 orders a folder's direct children. Only positions change; files never move on disk. */
export type ArrangeMode = 'type' | 'name' | 'date' | 'compact'
export const ARRANGE_MODES: { mode: ArrangeMode; label: string }[] = [
  { mode: 'type', label: '按类型分区（推荐）' },
  { mode: 'name', label: '按名称' },
  { mode: 'date', label: '按修改时间（新 → 旧）' },
  { mode: 'compact', label: '紧凑排列（保持当前顺序）' },
]
export const ARRANGE_LABEL: Record<ArrangeMode, string> = { type: '按类型分区', name: '按名称', date: '按修改时间', compact: '紧凑排列' }

export interface Arrangeable { name: string; kind?: 'file' | 'dir'; entry: { mtime?: number; fileType?: FileType } | null }

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const byName = (a: Arrangeable, b: Arrangeable) => collator.compare(a.name, b.name)
// Places first, then media, documents, code and the rest. Each group starts a new row.
const TYPE_RANK: Record<FileType, number> = { image: 1, video: 1, text: 2, doc: 2, code: 3, audio: 4 }
const rank = (item: Arrangeable) => item.kind === 'dir' ? 0 : TYPE_RANK[item.entry?.fileType ?? 'doc']

/** Rows of children in placement order. `compact` keeps the existing order in one group. */
export function arrangeGroups<T extends Arrangeable>(items: readonly T[], mode: ArrangeMode): T[][] {
  if (mode === 'compact') return [[...items]]
  if (mode === 'name') return [[...items].sort(byName)]
  if (mode === 'date') return [[...items].sort((a, b) => (b.entry?.mtime ?? 0) - (a.entry?.mtime ?? 0) || byName(a, b))]
  const groups: T[][] = []
  for (const item of [...items].sort(byName)) (groups[rank(item)] ??= []).push(item)
  return groups.filter(g => g?.length)
}
