import type { CanvasBucket, CanvasIndex, CanvasRegionSource } from '@core/canvasDirectory'
import type { Entry } from '@core/types'
import type { LayoutSnapshot } from '@core/directoryLayout'

export interface CanvasRead {
  entries: Entry[]
  snapshot: LayoutSnapshot
  index?: CanvasIndex
  loaded?: Map<string, Entry[]>
}

// Refresh just the resident groups. A version change during this read falls
// back to the complete, consistent listing instead of mixing two snapshots.
export async function readRegions(source: CanvasRegionSource, path: string, resident: Set<string>): Promise<CanvasRead | null> {
  const view = await source.overview(path)
  if (!view) return null
  const loaded = new Map<string, Entry[]>()
  const wanted = view.index.buckets.filter(bucket => resident.has(bucket.name))
  if (wanted.length > 16) return null
  for (let i = 0; i < wanted.length; i += 4) {
    const batch = wanted.slice(i, i + 4)
    const pages = await Promise.all(batch.map(bucket => source.files(path, view.index, bucket)))
    for (const [j, items] of pages.entries()) {
      if (!items) return null
      loaded.set(batch[j].name, items)
    }
  }
  return { ...view, loaded }
}

export function containsRank(bucket: CanvasBucket | undefined, position: number) {
  return !!bucket && bucket.offset <= position && position < bucket.offset + bucket.count
}
