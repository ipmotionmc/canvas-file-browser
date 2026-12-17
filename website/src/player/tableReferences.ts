import type { FileVersion } from '../../../src/core/operations'
import { csvValues } from '../../../src/core/csvTable'

/** Only interpret a reference list when all parts resolve locally. A literal
 * filename containing a separator takes precedence over any split. */
export function tableReferences(value: string, lookup: (name: string) => FileVersion | null) {
  const text = value.trim()
  if (!text || text.length > 4000 || !/\.(?:mp4|webm|png|jpg|jpeg|webp|avif|gif)\b/i.test(text)) return
  const whole = lookup(text)
  if (whole) return [whole]
  const list = csvValues(text)
  if (list.length > 12) return
  const resolved: FileVersion[] = []
  for (const key of list) {
    if (resolved.length >= 12) return
    const literal = key === text ? null : lookup(key)
    if (literal) {
      resolved.push(literal)
      continue
    }
    const parts = key.split(/\s+\+\s+/)
    if (parts.length < 2 || parts.length + resolved.length > 12) return
    for (const part of parts) {
      const version = lookup(part)
      if (!version) return
      resolved.push(version)
    }
  }
  return resolved.length ? [...new Set(resolved)] : undefined
}
