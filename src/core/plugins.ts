import { z } from 'zod'
import type { Entry } from './types'

const suffix = z.string().regex(/^\.[a-z0-9][a-z0-9._-]{0,31}$/)
const file = z.strictObject({ extensions: z.array(suffix).min(1).max(16) })
const folder = z.strictObject({
  marker: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}\.json$/),
  suffix: suffix.optional(),
})

export const manifestSchema = z.strictObject({
  apiVersion: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  name: z.string().trim().min(1).max(60),
  match: z.union([file, folder]),
  thumbnail: z.strictObject({
    label: z.string().trim().min(1).max(18),
    color: z.string().regex(/^#[\da-f]{6}$/i),
    layout: z.enum(['document', 'table', 'timeline']).default('document'),
    titleField: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/).optional(),
  }),
  logic: z.boolean().default(false),
  writeMarker: z.boolean().default(false),
}).refine(m => !m.writeMarker || 'marker' in m.match, 'Only folder plugins can save a marker')

export type Manifest = z.infer<typeof manifestSchema>
export type PluginCard = Pick<Manifest, 'id' | 'name' | 'thumbnail'> & { digest: string; title?: string }
export type PluginScope = 'project' | 'user' | 'example'
export type PluginItem = {
  scope: PluginScope
  id: string
  error?: string
  manifest?: Manifest
  digest?: string
  enabled?: boolean
}
export type Catalog = { items: PluginItem[]; user: string; project: string }
export const managementSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('scan'), root: z.string() }),
  z.strictObject({
    action: z.literal('enable'), root: z.string(),
    digest: z.string().regex(/^[a-f0-9]{64}$/), enabled: z.boolean(),
  }),
])
export type Management = z.infer<typeof managementSchema>
export const pluginActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('open'), key: z.uuid(), path: z.string().max(4096), digest: z.string().length(64) }),
  z.strictObject({ action: z.literal('close'), key: z.uuid() }),
  z.strictObject({ action: z.literal('hide'), key: z.uuid() }),
  z.strictObject({
    action: z.literal('show'), key: z.uuid(),
    x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive(),
  }),
])
export type PluginAction = z.infer<typeof pluginActionSchema>

// Keep the real directory identity for moves, permissions and references.
export function canvasKind(entry: Entry) {
  return entry.plugin ? 'file' : entry.kind
}

export function candidate(match: Manifest['match'], entry: Entry) {
  if (entry.seed || entry.seedSlot || (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.seed.json'))) return false
  const name = entry.name.toLowerCase()
  return 'marker' in match
    ? entry.kind === 'dir' && (!match.suffix || name.endsWith(match.suffix))
    : entry.kind === 'file' && match.extensions.some(ext => name.endsWith(ext))
}
