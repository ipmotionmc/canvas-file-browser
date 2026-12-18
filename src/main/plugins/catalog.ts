import { validateSources } from './validate'
import { createHash } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { candidate, manifestSchema, type Catalog, type Manifest, type PluginScope } from '@core/plugins'
import type { Entry } from '@core/types'
import { checkedPath, markerTitle, readText } from './access'
import { atomicFile, missing, projectDir, readPrivate } from '../projectStorage'

export type PackageFiles = { manifest: string; view: string; logic?: string; preview?: string }
export type Package = { manifest: Manifest; digest: string; view: string; logic?: string; preview?: string }
export type Registry = { catalog: Catalog; active: Package[]; sources: Map<string, PackageFiles> }

const permissions = z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(4096)
const approvals = (data: string) => join(data, 'plugin-approvals.json')

const grants = z.strictObject({
  version: z.literal(2), legacy: permissions,
  installations: z.record(z.string().regex(/^[a-f0-9]{64}$/), z.string().regex(/^[a-f0-9]{64}$/).nullable()),
})
async function enabled(data: string): Promise<z.infer<typeof grants>> {
  try {
    const bytes = await readPrivate(approvals(data), 2 * 1024 * 1024)
    const parsed = z.union([grants, permissions]).parse(JSON.parse(bytes.toString()))
    return Array.isArray(parsed) ? { version: 2, legacy: parsed, installations: {} } : parsed
  } catch (error) {
    if (!missing(error)) throw error
    return { version: 2, legacy: [], installations: {} }
  }
}

let writing = Promise.resolve()
export function approve(data: string, digest: string, allow: boolean, installation?: string) {
  const task = writing.then(async () => {
    const saved = await enabled(data)
    if (installation) {
      // A tombstone overrides all earlier grants for this location, including
      // digests migrated from a pre-versioned profile.
      saved.installations[installation] = allow ? digest : null
    } else {
      const legacy = new Set(saved.legacy)
      if (allow) legacy.add(digest)
      else legacy.delete(digest)
      saved.legacy = [...legacy]
    }
    const body = JSON.stringify(grants.parse(saved))
    if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw Error('Approval store is full')
    await atomicFile(approvals(data), body)
  })
  writing = task.catch(() => {})
  return task
}

export async function diskPackage(path: string): Promise<PackageFiles> {
  const manifest = (await readPrivate(join(path, 'plugin.json'), 8192)).toString()
  const spec = manifestSchema.parse(JSON.parse(manifest))
  const read = async (name: string) => (await readPrivate(join(path, name), 512 * 1024)).toString()
  return { manifest, view: await read('view.html'), logic: spec.logic ? await read('logic.js') : undefined,
    preview: spec.thumbnail.provider ? await read('thumbnail.js') : undefined }
}

// A grant covers an immutable snapshot at one installation location. Project
// authors cannot enable code by copying an approvals file into a workspace.
export async function discover(root: string, data: string, examples: PackageFiles[] = []): Promise<Registry> {
  const catalog: Catalog = { items: [], user: join(data, 'plugins'), project: join(root, '.canvas', 'plugins') }
  const active: Package[] = []
  const sources = new Map<string, PackageFiles>()
  const saved = await enabled(data)
  function add(scope: PluginScope, location: string, files: PackageFiles, id?: string) {
    const manifest = manifestSchema.parse(JSON.parse(files.manifest))
    if (id && id !== manifest.id) throw Error('Plugin id must match the package directory')
    if (!files.view.trim() || (manifest.logic && !files.logic?.trim())) throw Error('Empty plugin entry point')
    if (manifest.thumbnail.provider && !files.preview?.trim()) throw Error('Missing thumbnail.js')
    validateSources(files)
    const installation = createHash('sha256').update(JSON.stringify([scope, location, manifest.id])).digest('hex')
    const digest = createHash('sha256').update(JSON.stringify([scope, location, files])).digest('hex')
    const selected = saved.installations[installation]
    const enabled = selected === undefined ? saved.legacy.includes(digest) : selected === digest
    sources.set(digest, files)
    catalog.items.push({ scope, id: manifest.id, manifest, digest, installation, enabled })
    if (enabled) active.push({ manifest, digest, view: files.view, logic: files.logic, preview: files.preview })
  }
  function invalid(scope: PluginScope, id: string, error: unknown) {
    const message = error instanceof Error ? error.message : 'Invalid package'
    catalog.items.push({ scope, id, error: message.slice(0, 300) })
  }
  for (const scope of ['project', 'user'] as const) {
    try {
      const dir = scope === 'project' ? await projectDir(root, 'plugins') : catalog.user
      if (!(await lstat(dir)).isDirectory()) throw Error('Expected a plugin directory')
      const folders = (await readdir(dir, { withFileTypes: true })).filter(item => item.isDirectory() && !item.name.startsWith('.'))
      folders.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      if (folders.length > 64) invalid(scope, dir, Error('Only the first 64 packages are scanned'))
      for (const item of folders.slice(0, 64)) {
        const path = join(dir, item.name)
        try { add(scope, path, await diskPackage(path), item.name) }
        catch (error) { invalid(scope, item.name, error) }
      }
    } catch (error) {
      if (!missing(error)) invalid(scope, catalog[scope], error)
    }
  }
  for (const example of examples) add('example', 'bundled', example)
  return { catalog, active, sources }
}

export async function matchPlugin(active: Package[], entry: Entry) {
  for (const pkg of active) {
    const { match } = pkg.manifest
    if (!candidate(match, entry)) continue
    if ('marker' in match) {
      const marker = await lstat(join(entry.path, match.marker)).catch(() => null)
      if (!marker?.isFile() || marker.nlink !== 1) continue
      if (match.requires) {
        let ok = true
        for (const child of match.requires) {
          const stat = await lstat(join(entry.path, child.name)).catch(() => null)
          if (!(child.kind === 'dir' ? stat?.isDirectory() : stat?.isFile() && stat.nlink === 1)) {
            ok = false
            break
          }
        }
        if (!ok) continue
      }
      if (match.where) {
        try {
          const text = await readText(join(entry.path, match.marker), 256 * 1024)
          const value = z.record(z.string(), z.unknown()).parse(JSON.parse(text))
          if (value[match.where.field] !== match.where.equals) continue
        } catch { continue }
      }
    }
    return pkg
  }
}

// Match projects before the local source tries to count their children.
export function folderCards(root: string, active: Package[]) {
  const folders = active.filter(pkg => 'marker' in pkg.manifest.match)
  if (!folders.length) return
  return async (entry: Entry) => {
    if (!folders.some(pkg => candidate(pkg.manifest.match, entry))) return
    if (!await checkedPath(root, entry.path).catch(() => null)) return
    const pkg = await matchPlugin(folders, entry)
    if (!pkg) return
    const { id, name, thumbnail, match } = pkg.manifest
    const title = thumbnail.titleField && 'marker' in match
      ? await markerTitle(root, join(entry.path, match.marker), thumbnail.titleField).catch(() => undefined)
      : undefined
    const st = thumbnail.provider && 'marker' in match
      ? await lstat(join(entry.path, match.marker)).catch(() => null) : undefined
    const stamp = st ? [st.ino, st.size, st.mtimeMs].join('-') : undefined
    return { id, name, thumbnail, digest: pkg.digest, title, stamp }
  }
}

// Do not run scripts or fan out unbounded marker I/O
// while listing. Rendering code is only sent to the isolated tab on open.
export async function decorate(active: Package[], entries: Entry[]) {
  if (!active.length) return entries
  let cursor = 0
  async function worker() {
    while (cursor < entries.length) {
      const entry = entries[cursor++]
      const pkg = await matchPlugin(active, entry)
      if (!pkg) continue
      const { id, name, thumbnail } = pkg.manifest
      entry.plugin = { id, name, thumbnail, digest: pkg.digest }
    }
  }
  await Promise.all(Array.from({ length: Math.min(16, entries.length) }, worker))
  return entries
}
