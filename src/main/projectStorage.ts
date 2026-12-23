import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, dirname, relative, resolve, sep } from 'node:path'
import { pathWithin } from './pathWithin'

export const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

// Conversations and job records are private. Settings of plugins, such as the views of a table, belong to the project.
const PRIVATE = '*\n', IGNORED = '*\n!.gitignore\n!plugins/\n!plugins/**\n'
/** Projects from before that distinction ignored everything. A rule someone wrote themselves is left alone. */
export async function shareSettings(root: string) {
  const file = join(root, '.canvas', '.gitignore')
  const stat = await fs.lstat(file).catch((error) => { if (missing(error)) return null; throw error })
  if (stat?.isFile() && stat.size === PRIVATE.length && await fs.readFile(file, 'utf8') === PRIVATE) await atomicFile(file, IGNORED)
}

// Only application-controlled segments may be used for metadata. Never create a
// disappeared project, follow a metadata symlink or write into its replacement.
export async function projectDir(root: string, section = '', create = false) {
  let path = root
  for (const part of ['.canvas', ...section.split('/').filter(Boolean)]) {
    if (!/^[a-z-]+$/.test(part) && part !== '.canvas') throw new Error('无效的项目元数据目录')
    path = join(path, part)
    if (create) {
      try {
        await fs.mkdir(path, { mode: 0o700 })
        if (section && part === section.split('/')[0]) {
          await fs.writeFile(join(root, '.canvas', '.gitignore'), IGNORED, { flag: 'wx', mode: 0o600 })
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const stat = await fs.lstat(path)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('项目元数据目录必须是真实文件夹')
  }
  return path
}

export async function readPrivate(path: string, limit = 32 * 1024 * 1024) {
  const stat = await fs.lstat(path)
  if (!stat.isFile() || stat.size > limit) throw new Error('项目记录文件类型或大小异常')
  return fs.readFile(path)
}

export async function atomicFile(path: string, data: string | Buffer, exclusive = false) {
  const tmp = join(dirname(path), '.' + randomUUID() + '.tmp')
  try {
    await fs.writeFile(tmp, data, { flag: 'wx', mode: 0o600 })
    if (exclusive) await fs.link(tmp, path)
    else await fs.rename(tmp, path)
  } finally {
    await fs.unlink(tmp).catch(() => {})
  }
}

export function portablePath(root: string, path: string) {
  if (!pathWithin(root, path)) throw new Error('记录中的路径超出项目范围')
  return relative(root, path).split(sep).join('/') || '.'
}

export function localPath(root: string, path: string) {
  if (path === '.') return root
  const invalid = sep === '\\' ? /[:\\\0]/ : /[\\\0]/
  if (/^[a-z]:\//i.test(path)) throw new Error('项目记录中的相对路径无效')
  if (path.split('/').some((p) => !p || p === '..' || p === '.' || invalid.test(p) || p === '.canvas'))
    throw new Error('项目记录中的相对路径无效')
  const result = resolve(root, path)
  if (!pathWithin(root, result)) throw new Error('记录中的路径超出项目范围')
  return result
}
