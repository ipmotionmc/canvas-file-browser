import { z } from 'zod'
import type { Entry } from './types'

const suffix = z.string().regex(/^\.[a-z0-9][a-z0-9._-]{0,31}$/)
const file = z.strictObject({ extensions: z.array(suffix).min(1).max(16) })
const folder = z.strictObject({
  marker: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}\.json$/),
  suffix: suffix.optional(),
  requires: z.array(z.strictObject({
    name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/),
    kind: z.enum(['file', 'dir']),
  })).max(8).optional(),
  where: z.strictObject({
    field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/),
    equals: z.union([z.string().max(100), z.number(), z.boolean()]),
  }).optional(),
})

export const manifestSchema = z.strictObject({
  apiVersion: z.literal(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/).max(30).optional(),
  sample: z.string().max(120).regex(/^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*$/).optional(),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  name: z.string().trim().min(1).max(60),
  match: z.union([file, folder]),
  thumbnail: z.strictObject({
    label: z.string().trim().min(1).max(18),
    color: z.string().regex(/^#[\da-f]{6}$/i),
    layout: z.enum(['document', 'table', 'timeline', 'icon']).default('document'),
    provider: z.boolean().optional(),
    titleField: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/).optional(),
  }),
  logic: z.boolean().default(false),
  writeMarker: z.boolean().default(false),
}).refine(m => !m.writeMarker || 'marker' in m.match, 'Only folder plugins can save a marker')

export type Manifest = z.infer<typeof manifestSchema>
export type PluginCard = Pick<Manifest, 'id' | 'name' | 'thumbnail'> & { digest: string; title?: string; stamp?: string }
const item = z.strictObject({
  scope: z.enum(['project', 'user', 'example']), id: z.string(),
  installation: z.string().optional(),
  error: z.string().optional(), manifest: manifestSchema.optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(), enabled: z.boolean().optional(),
})
export const catalogSchema = z.strictObject({
  nativeCount: z.number().int().nonnegative().optional(),
  items: z.array(item), user: z.string(), project: z.string(),
})
export const pluginError = z.tuple([z.uuid(), z.string().max(300)])
export type PluginItem = z.infer<typeof item>
export type PluginScope = PluginItem['scope']
export type Catalog = z.infer<typeof catalogSchema>
export const managementSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('install'), root: z.string() }),
  z.strictObject({ action: z.literal('export'), root: z.string(), digest: z.string().length(64) }),
  z.strictObject({ action: z.literal('remove'), root: z.string(), digest: z.string().length(64) }),
  z.strictObject({ action: z.literal('native'), root: z.string(), path: z.string().max(4096) }),
  z.strictObject({ action: z.literal('resetViewers'), root: z.string() }),
  z.strictObject({ action: z.literal('inspect'), root: z.string() }),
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

export const thumbnailRequest = z.strictObject({
  path: z.string().max(4096), digest: z.string().regex(/^[0-9a-f]{64}$/),
})
export const artwork = z.strictObject({
  title: z.string().max(100).optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  lines: z.array(z.string().max(120)).max(4).optional(),
  bars: z.array(z.number().nonnegative().max(1e9)).max(64).optional(),
  // Optional RGBA pixels from a canvas. Fixed dimensions cap decoded memory.
  pixels: z.instanceof(Uint8ClampedArray).refine(data => data.length === 256 * 160 * 4).optional(),
})
export type Artwork = z.infer<typeof artwork>

export const healthSchema = z.strictObject({
  key: z.uuid(), memory: z.number().nonnegative(), cpu: z.number().nonnegative(),
  roles: z.number().int().min(1).max(2), warning: z.string().max(220),
})
export type Health = z.infer<typeof healthSchema>
