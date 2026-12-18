import { z } from 'zod'

export const hash = z.string().regex(/^[0-9a-f]{64}$/)
export const record = z.record(z.string(), z.unknown())
export const snapshot = z.strictObject({ revision: hash, value: record })
export const info = z.strictObject({ name: z.string(), marker: z.string().nullable() })
export const assetPage = z.strictObject({
  items: z.array(z.strictObject({ name: z.string(), kind: z.enum(['file', 'dir']) })).max(256),
  next: z.uuid().nullable(), revision: z.string(),
})
export const table = z.strictObject({
  headers: z.array(z.string()), rows: z.array(z.array(z.string())), warning: z.string().optional(),
})

const id = z.number().int().positive()
const payload = z.unknown().refine(value => value !== undefined)
export const requestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('call'), id, input: payload }),
  z.strictObject({ type: z.literal('cancel'), id }),
])
export const replySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ok'), id, value: payload }),
  z.strictObject({ type: z.literal('error'), id, error: z.string().max(1024) }),
  z.strictObject({ type: z.literal('progress'), id, progress: z.number().min(0).max(1) }),
])
export const ready = z.strictObject({ type: z.literal('ready') })

// Check both ends of the relay, including binary payloads. Exclude cycles,
// large object graphs and deeply nested values before forwarding them.
export function bounded(value: unknown) {
  let bytes = 0, nodes = 0
  function visit(v: unknown, depth: number): boolean {
    if (++nodes > 100000 || depth > 48) return false
    bytes += 8
    if (typeof v === 'string') bytes += 2 * v.length
    else if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) bytes += ArrayBuffer.isView(v) ? v.buffer.byteLength : v.byteLength
    else if (v && typeof v === 'object') {
      if (Array.isArray(v)) {
        if (v.length > 100000 || !v.every(item => visit(item, depth + 1))) return false
      } else {
        if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return false
        for (const [key, item] of Object.entries(v)) {
          bytes += 2 * key.length
          if (!visit(item, depth + 1)) return false
        }
      }
    } else if (v != null && typeof v !== 'number' && typeof v !== 'boolean') return false
    return bytes <= 4 * 1024 * 1024
  }
  return visit(value, 0)
}
