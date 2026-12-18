import { bucketSize, keepDirsMax, monthParts } from '@core/canvasDirectory'
import type { Entry } from '@core/types'

// 大目录自动分桶：画布层的视图逻辑，不改文件系统

export const BUCKET_N = bucketSize            // 直接子项超过此数就分桶
const KEEP_DIRS_MAX = keepDirsMax               // 子目录不多时保持直接可见，只把文件分桶

export interface Bucket { name: string; items: Entry[] }
export type Grouped = { direct: Entry[]; buckets: Bucket[] }

function monthKey(t: number) {
  const d = new Date(t)
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
}

export function group(entries: Entry[]): Grouped {
  if (entries.length <= BUCKET_N) return { direct: entries, buckets: [] }
  const dirs = entries.filter(e => e.kind === 'dir')
  const keepDirs = dirs.length <= KEEP_DIRS_MAX
  const direct = keepDirs ? dirs : []
  const rest = keepDirs ? entries.filter(e => e.kind !== 'dir') : entries
  const groups = new Map<string, Entry[]>()
  for (const e of rest) {
    const k = monthKey(e.mtime)
    let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(e)
  }
  const buckets: Bucket[] = []
  for (const key of [...groups.keys()].sort().reverse()) {
    const items = groups.get(key)!.sort((a, b) => b.mtime - a.mtime)
    for (const {name, offset, count} of monthParts(key, items.length))
      buckets.push({ name, items: items.slice(offset, offset + count) })
  }
  return { direct, buckets }
}

/** 加载前只知道条目数，估一个格子数用来画占位 */
export function estimateSlots(childCount: number) {
  return childCount > BUCKET_N ? Math.ceil(childCount / 150) : childCount
}
