import type { Entry } from './types'
import type { LayoutSnapshot } from './directoryLayout'

export const bucketSize = 200
export const keepDirsMax = 60
export const overviewThreshold = 1000

// The same partition (including the short final group) must be used by
// desktop, cloud snapshots and cloud viewport queries.
export function monthParts(month: string, count: number) {
  const parts = Math.ceil(count / bucketSize)
  const per = Math.ceil(count / parts)
  return Array.from({ length: parts }, (_, i) => ({
    name: parts === 1 ? month : `${month} (${i + 1}/${parts})`,
    offset: i * per,
    count: Math.min(per, count - i * per),
  }))
}

export interface CanvasBucket {
  name: string
  offset: number
  count: number
}
export interface CanvasIndex {
  directory: string
  version: number
  buckets: CanvasBucket[]
}
export interface CanvasOverview {
  entries: Entry[]
  snapshot: LayoutSnapshot
  index: CanvasIndex
}
export interface CanvasRegionSource {
  overview(path: string): Promise<CanvasOverview | null>
  files(path: string, index: CanvasIndex, bucket: CanvasBucket): Promise<Entry[] | null>
  position(path: string, index: CanvasIndex): Promise<number | null>
}
