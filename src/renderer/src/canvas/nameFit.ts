/** System v0.1 · file names. Never cut to "01_人…": wrap to two lines, then shorten the middle and keep the extension. */
export type Measure = (text: string) => number
const ELLIPSIS = '…'

export function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 8 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

function endEllipsis(text: string, maxW: number, measure: Measure) {
  let lo = 0, hi = text.length
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (measure(text.slice(0, m) + ELLIPSIS) <= maxW) lo = m; else hi = m - 1 }
  return lo ? text.slice(0, lo) + ELLIPSIS : ''
}

/** One line. Keeps the start and end of the name (60/40) and always the extension. */
export function fitName(name: string, maxW: number, measure: Measure): string {
  if (maxW <= 0) return ''
  if (measure(name) <= maxW) return name
  const [stem, ext] = splitExtension(name)
  const build = (k: number) => { const tail = Math.floor(k * 0.4); return stem.slice(0, k - tail) + ELLIPSIS + (tail ? stem.slice(stem.length - tail) : '') + ext }
  if (measure(build(1)) > maxW) return endEllipsis(name, maxW, measure)
  let lo = 1, hi = stem.length - 1
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (measure(build(m)) <= maxW) lo = m; else hi = m - 1 }
  return build(lo)
}

/** Up to `lines` lines. Breaks by character (CJK has no spaces), preferring a space, _ or - near the end. */
export function wrapName(name: string, maxW: number, measure: Measure, lines = 2): string[] {
  if (maxW <= 0) return []
  if (lines <= 1 || measure(name) <= maxW) return [fitName(name, maxW, measure)]
  const out: string[] = []
  let rest = name
  while (out.length < lines - 1) {
    let lo = 1, hi = rest.length
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (measure(rest.slice(0, m)) <= maxW) lo = m; else hi = m - 1 }
    let cut = lo
    for (let i = lo; i > Math.floor(lo * 0.6); i--) if (/[\s_\-]/.test(rest[i - 1])) { cut = i; break }
    out.push(rest.slice(0, cut)); rest = rest.slice(cut)
    if (measure(rest) <= maxW) { out.push(rest); return out }
  }
  out.push(fitName(rest, maxW, measure))
  return out
}
