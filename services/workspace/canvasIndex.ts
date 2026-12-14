import type { DatabaseSync } from 'node:sqlite'
import { monthParts, type CanvasBucket } from '@core/canvasDirectory'

// Month boundaries are local to the viewer. Search by UTC milliseconds so DST,
// fractional offsets and years on either side of the host clock all agree with
// the renderer. Work per month is bounded regardless of file count.
export function canvasBuckets(db: DatabaseSync, tenant: string, dir: string, timeZone: string, total: number) {
  if (typeof timeZone !== 'string' || timeZone.length > 80) return null
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' })
  const oldest = Number(db.prepare(`SELECT mtime FROM entries WHERE tenant=? AND parentId=? AND kind='file'
    ORDER BY mtime ASC LIMIT 1`).get(tenant, dir)?.mtime)
  const newest = db.prepare(`SELECT mtime FROM entries WHERE tenant=? AND parentId=? AND kind='file'
    AND mtime<? ORDER BY mtime DESC LIMIT 1`)
  const count = db.prepare(`SELECT count(*) AS n FROM entries WHERE tenant=? AND parentId=? AND kind='file'
    AND mtime>=? AND mtime<?`)
  const buckets: CanvasBucket[] = []
  let end = Number.MAX_SAFE_INTEGER, offset = 0
  while (true) {
    const row = newest.get(tenant, dir, end)
    if (!row) return buckets
    if (buckets.length >= 512) return null
    let high = Number(row.mtime)
    const key = formatter.format(high)
    let low = high - 33 * 86400000
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2)
      if (formatter.format(mid) === key) high = mid
      else low = mid
    }
    const [month, year] = key.split('/')
    const n = oldest >= high ? total - offset : Number(count.get(tenant, dir, high, end)!.n)
    if (!n) return null
    for (const part of monthParts(year + '-' + month, n))
      buckets.push({ ...part, offset: offset + part.offset })
    offset += n
    if (offset === total) return buckets
    end = high
  }
}
