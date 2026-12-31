import { verify } from 'node:crypto'
import { z } from 'zod'
import { permissionLabels, pluginId, type PluginPermission } from '@core/plugins'
import { newer } from '@core/macRelease'

// Our own plugins are published on the CDN, independent of the application's releases. A signed list names every
// version clients may use, by the digest of its archive and of its files. The key is not the one for application
// updates, so publishing plugins never needs the key that can replace the application.
export const pluginOrigin = 'https://oss.zqyd.setbug.com/bohu/plugins/'
export const catalogName = 'index.json'
/** scripts/release/plugins-public.pem. A test keeps the two the same. */
export const pluginPublicKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAl2WN95I3aOMffLgo0OnzJOorEYiAqPGdDJX4FlHZIJY=
-----END PUBLIC KEY-----
`
export const MAX_ARCHIVE = 100 * 1024 * 1024

const version = z.string().max(20).regex(/^\d+\.\d+\.\d+$/), digest = z.string().regex(/^[a-f0-9]{64}$/)
const release = z.object({
  version,
  /** The oldest application this version works with. */
  app: version,
  size: z.number().int().min(1).max(MAX_ARCHIVE),
  /** Of the archive, checked while it downloads. */
  sha256: digest,
  /** Of the unpacked files, checked at every start. */
  content: digest,
  permissions: z.string().max(40).array().max(20),
  /** File names it opens. The user sees them before it is installed. */
  opens: z.string().max(200).array().max(100),
})
const catalog = z.object({
  kind: z.literal('bohu-plugins'),
  serial: z.number().int().min(1),
  /** Newest first. A version that is taken back is removed, and clients return to the one before. */
  plugins: z.record(pluginId, release.array().max(50)),
}).refine((c) => Object.values(c.plugins).every((list) => list.every((r, i) => !i || newer(list[i - 1].version, r.version))), 'order')
export type PluginRelease = z.infer<typeof release>
export type PluginCatalog = z.infer<typeof catalog>

export const parseCatalog = (value: unknown): PluginCatalog => {
  const parsed = catalog.safeParse(value)
  if (!parsed.success) throw Error('Invalid plugin list: ' + parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '))
  return parsed.data
}
/** The signature covers everything else in the list, also what this version of the application does not know. */
export function verifyCatalog(value: unknown, publicKey: string): PluginCatalog {
  if (!value || typeof value !== 'object') throw Error('Missing plugin list')
  const { signature, ...rest } = value as { signature?: unknown }
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(rest)), publicKey, Buffer.from(signature, 'base64')))
    throw Error('Invalid plugin list signature')
  return parseCatalog(rest)
}

/** The name follows from the entry, so the list cannot point anywhere else. */
export const archiveName = (id: string, version: string) => `${id}/${version}.tgz`
export type UsableRelease = Omit<PluginRelease, 'permissions'> & { permissions: PluginPermission[] }
/** Versions this application can run, newest first. */
export const usable = (list: PluginRelease[], app: string) =>
  list.filter((r): r is UsableRelease => !newer(r.app, app) && r.permissions.every((p) => Object.hasOwn(permissionLabels, p)))

/** What the user was shown before a plugin is installed. Anything else is not. */
export interface Shown { version: string; permissions: string[]; opens: string[]; extends?: string[] }
export function expect(to: Shown, seen: Shown) {
  if (to.extends?.some((e) => !seen?.extends?.includes(e))) throw Error('插件刚刚有了新版本，请重新确认权限')
  if (seen?.version !== to.version || !to.permissions.every((p) => seen.permissions?.includes(p)) || !to.opens.every((o) => seen.opens?.includes(o))) throw Error('插件刚刚有了新版本，请重新确认权限')
}
