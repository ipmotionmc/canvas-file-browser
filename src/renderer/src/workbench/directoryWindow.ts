import type { DirectoryView } from '../ui/store'

/** Fixed row heights keep scroll offsets independent of image/video decoding.
 * Keep whole rows mounted, including a small buffer at both viewport edges. */
export function directoryWindow(
  mode: DirectoryView,
  count: number,
  width: number,
  height: number,
  top: number
) {
  const list = mode === 'list',
    gallery = mode === 'gallery'
  const pad = list ? 12 : 18,
    gap = list ? 0 : 8
  const columns = list ? 1 : Math.max(1, Math.floor((width - 2 * pad + gap) / ((gallery ? 210 : 120) + gap)))
  const row = list ? 40 : gallery ? 214 : 150
  const pitch = row + gap
  const rows = Math.ceil(count / columns)
  const buffer = list ? 8 : 2
  const length = Math.ceil(height / pitch) + 1 + 2 * buffer
  const start = Math.max(0, Math.min(rows - length, Math.floor((top - pad) / pitch) - buffer))
  const end = Math.min(rows, start + length)
  return {
    start: start * columns,
    end: Math.min(count, end * columns),
    columns,
    row,
    pitch,
    pad,
    before: Math.max(0, start * pitch - gap),
    after: Math.max(0, (rows - end) * pitch - gap),
  }
}

export interface DirectoryPosition {
  sort?: 'name' | 'modified' | 'size'
  selected?: string
  scroll: Partial<Record<DirectoryView, number>>
}

/** Only hold paths and offsets, never file snapshots or thumbnails. */
export function rememberDirectory(positions: Map<string, DirectoryPosition>, path: string) {
  const position: DirectoryPosition = positions.get(path) ?? { scroll: {} }
  positions.delete(path)
  positions.set(path, position)
  if (positions.size > 64) positions.delete(positions.keys().next().value!)
  return position
}

export function directoryKeyIndex(key: string, index: number, columns: number, count: number) {
  if (!count) return null
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const delta =
    key === 'ArrowRight'
      ? 1
      : key === 'ArrowLeft'
        ? -1
        : key === 'ArrowUp'
          ? -columns
          : key === 'ArrowDown'
            ? columns
            : 0
  if (!delta) return null
  return index < 0 ? 0 : Math.min(count - 1, Math.max(0, index + delta))
}
