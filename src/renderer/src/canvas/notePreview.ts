// Only wrap the visible excerpt. The text store replaces its lines on reload,
// so cached fragments cannot keep an evicted document alive.
const cache = new WeakMap<readonly string[], { key: string; rows: string[] }>()
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function notePreview(lines: readonly string[], width: number, limit: number,
  ctx: Pick<CanvasRenderingContext2D, 'font' | 'measureText'>) {
  const available = Math.floor(width / 4) * 4
  const key = [available, limit, ctx.font].join('/')
  const hit = cache.get(lines)
  if (hit?.key === key) return hit.rows
  const rows: string[] = []
  const fits = (s: string) => ctx.measureText(s).width <= available
  // A single minified file or a long run of blank lines must not block paint.
  for (let i = 0; i < Math.min(48, lines.length) && rows.length < limit; i++) {
    const source = lines[i]
    let text = source.slice(0, 2048).trim()
    while (text && rows.length < limit) {
      const last = rows.length === limit - 1
      const suffix = last && (source.length > 2048 || i < lines.length - 1) ? '…' : ''
      if (text.length <= 256 && fits(text + suffix)) { rows.push(text + suffix); break }
      const chunk = text.slice(0, 256)
      const cuts = Array.from(graphemes.segment(chunk), s => s.index)
      if (text.length <= 256) cuts.push(chunk.length)
      const tail = last ? '…' : ''
      let low = 0, high = cuts.length - 1
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (fits(chunk.slice(0, cuts[mid]) + tail)) low = mid
        else high = mid - 1
      }
      if (!low) { rows.push('…'); break }
      let end = cuts[low]
      const space = chunk.lastIndexOf(' ', end)
      if (space >= end * .45 && /[a-z0-9]/i.test(chunk[end] ?? '')) end = space
      else if (low > 1 && /^[，。！？、：；）】》”]/u.test(chunk.slice(end))) end = cuts[low - 1]
      rows.push(chunk.slice(0, end).trimEnd() + tail)
      text = text.slice(end).trimStart()
    }
  }
  cache.set(lines, { key, rows })
  return rows
}
