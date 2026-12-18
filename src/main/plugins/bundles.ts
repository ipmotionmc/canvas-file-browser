import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { manifestSchema } from '@core/plugins'
import { missing, readPrivate } from '../projectStorage'
import { validateSources } from './validate'
import { diskPackage, type PackageFiles } from './catalog'

const source = (limit: number) => z.string().refine(s => !!s.trim() && Buffer.byteLength(s) <= limit)
const script = source(512 * 1024)
const bundle = z.strictObject({
  format: z.literal('bohu-plugin/v1'),
  files: z.strictObject({
    manifest: source(8192), view: script, logic: script.optional(), preview: script.optional(),
  }),
})

// No archive extraction or package-provided paths. Install only the four
// canonical file names and verify the same entry points used by discovery.
export function unpack(text: string) {
  const { files } = bundle.parse(JSON.parse(text))
  const manifest = manifestSchema.parse(JSON.parse(files.manifest))
  if (manifest.logic !== !!files.logic || !!manifest.thumbnail.provider !== !!files.preview)
    throw Error('Bundle entry points do not match the manifest')
  validateSources(files)
  return { manifest, files }
}

export function pack(files: PackageFiles) {
  const text = JSON.stringify({ format: 'bohu-plugin/v1', files })
  unpack(text)
  return text
}

export async function readBundle(path: string) {
  return unpack((await readPrivate(path, 10 * 1024 * 1024)).toString('utf8'))
}

async function ensureDirectory(path: string) {
  await mkdir(path, { mode: 0o700 }).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!(await lstat(path)).isDirectory()) throw Error('Expected a real directory')
}

export async function install(data: string, input: PackageFiles, expected?: PackageFiles) {
  const { manifest, files } = unpack(pack(input))
  const directory = join(data, 'plugins')
  await ensureDirectory(directory)
  const path = join(directory, manifest.id)
  const stage = join(directory, '.install-' + randomUUID())
  await mkdir(stage, { mode: 0o700 })
  try {
    const write = (name: string, text: string) => writeFile(join(stage, name), text, { flag: 'wx', mode: 0o600 })
    await write('plugin.json', files.manifest)
    await write('view.html', files.view)
    if (files.logic) await write('logic.js', files.logic)
    if (files.preview) await write('thumbnail.js', files.preview)
    const previous = await lstat(path).catch(error => { if (!missing(error)) throw error })
    let backup: string | undefined
    if (previous) {
      if (!previous.isDirectory() || !expected || pack(await diskPackage(path)) !== pack(expected))
        throw Error('Installation changed. Rescan before replacing it.')
      const history = join(data, 'plugin-versions')
      await ensureDirectory(history)
      backup = join(history, manifest.id + '-' + randomUUID())
      await rename(path, backup)
    } else if (expected) throw Error('Installation missing')
    try { await rename(stage, path) }
    catch (error) {
      if (backup) await rename(backup, path)
      throw error
    }
    return backup
  } finally {
    // Only the unique staging directory belongs to this operation.
    await rm(stage, { recursive: true, force: true })
  }
}
