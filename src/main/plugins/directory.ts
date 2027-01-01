import { verify } from 'node:crypto'
import { z } from 'zod'
import { pluginId } from '@core/plugins'
import type { Offered } from './offers'

// Which plugins from other repositories can be installed. The application comes with a list, and a newer one is on the
// CDN, so a new plugin needs no release of the application. It is signed with the key of our own plugins: whoever can
// name a plugin here names the key that its versions are signed with.
export const directoryName = 'offers.json'

const text = (max: number) => z.string().min(1).max(max), words = z.object({ name: text(40), about: text(300) })
const entry = words.extend({
  id: pluginId,
  color: z.string().regex(/^#[0-9a-f]{6}$/),
  /** Shown as a picture, so nothing in it runs. */
  icon: z.string().startsWith('<svg ').max(20_000).optional(),
  /** Its own, of Ed25519. */
  publicKey: z.string().max(400).startsWith('-----BEGIN PUBLIC KEY-----'),
  extends: z.string().max(100).array().max(64).optional(),
  words: z.object({ en: words.optional(), 'zh-TW': words.optional() }).optional(),
})
const directory = z.object({
  kind: z.literal('bohu-plugin-offers'),
  serial: z.number().int().min(1),
  plugins: entry.array().max(200),
}).refine((d) => new Set(d.plugins.map((p) => p.id)).size === d.plugins.length, 'The same plugin twice')
export type Directory = z.infer<typeof directory>

export const parseDirectory = (value: unknown): Directory => directory.parse(value)
export function verifyDirectory(value: unknown, publicKey: string): Directory {
  const { signature, ...rest } = (value ?? {}) as { signature?: unknown }
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(rest)), publicKey, Buffer.from(signature, 'base64'))) throw Error('Invalid signature')
  return parseDirectory(rest)
}
/** Where a plugin is follows from its id, so the list cannot point anywhere else. */
export const placed = (list: Directory, origin: string): Offered[] => list.plugins.map((p) => ({ ...p, origin: new URL(p.id + '/', origin).href }))
