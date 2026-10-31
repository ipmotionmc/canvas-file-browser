import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { AgentFileChange } from '@core/agent'

export function pathWithin(root: string, path: string) {
  const rel = relative(root, resolve(path))
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && !isAbsolute(rel))
}

/** Existing ancestors are resolved too, so a new file through a symlink isn't auto-approved. */
export async function scopedPath(root: string, path: string): Promise<boolean> {
  const absolute = resolve(root, path)
  if (!pathWithin(root, absolute)) return false
  let ancestor = absolute
  for (;;) {
    try { return pathWithin(root, await fs.realpath(ancestor)) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
      const parent = dirname(ancestor)
      if (parent === ancestor) return false
      ancestor = parent
    }
  }
}

export interface FileSnapshot { files: Map<string, string>; partial: boolean }
const ignored = new Set(['node_modules', 'dist', 'build', 'target', 'coverage', '__pycache__', 'venv', 'layout.json'])
export async function snapshotFiles(root: string, limit = 50000): Promise<FileSnapshot> {
  const result: FileSnapshot = { files: new Map(), partial: false }
  const directories = [root]
  let seen = 0
  while (directories.length) {
    const dir = directories.pop()!
    let entries
    try { entries = await fs.readdir(dir, { withFileTypes: true }) }
    catch { result.partial = true; continue }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || ignored.has(entry.name) || entry.isSymbolicLink()) continue
      if (++seen > limit) { result.partial = true; return result }
      const path = join(dir, entry.name)
      if (entry.isDirectory()) directories.push(path)
      else if (entry.isFile()) {
        try {
          const stat = await fs.stat(path, { bigint: true })
          result.files.set(path, `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`)
        } catch { result.partial = true }
      }
    }
  }
  return result
}

export function changedFiles(before: FileSnapshot, after: FileSnapshot): AgentFileChange[] {
  const changes: AgentFileChange[] = []
  for (const [path, revision] of after.files) {
    const old = before.files.get(path)
    // A partial baseline cannot establish that a previously unseen file is new.
    if (old !== revision && (old !== undefined || !before.partial)) changes.push({ path, name: basename(path), kind: old === undefined ? 'added' : 'modified' })
  }
  if (!after.partial) for (const path of before.files.keys()) if (!after.files.has(path)) changes.push({ path, name: basename(path), kind: 'deleted' })
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}
