import { promises as fs } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { AgentFileChange, AgentReference } from '@core/agent'

import { pathWithin } from '../pathWithin'
export { pathWithin }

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
// A short-lived name index for the composer. Breadth first keeps top-level
// folders reachable even when a nested asset library is very large.
export async function referenceFiles(root: string, cwd: string, limit = 10000, maxDirs = 300) {
  const canonical = await fs.realpath(cwd)
  if (!pathWithin(await fs.realpath(root), canonical)) throw new Error('工作目录无效')
  const files: AgentReference[] = []
  const directories = [cwd]
  let partial = false
  for (let i = 0; i < directories.length; i++) {
    if (i >= maxDirs) return { files, partial: true }
    const dir = directories[i]
    try {
      const real = await fs.realpath(dir)
      if (!pathWithin(canonical, real)) { partial = true; continue }
      const entries = await fs.readdir(real, { withFileTypes: true })
      for (const entry of entries) {
        const name = entry.name
        if (name.startsWith('.') || ignored.has(name) || (!entry.isFile() && !entry.isDirectory())) continue
        if (files.length >= limit) return { files, partial: true }
        const path = join(dir, name)
        if (entry.isDirectory()) directories.push(path)
        files.push({ name, path, kind: entry.isDirectory() ? 'dir' : 'file' })
      }
    } catch {
      if (!i) throw new Error('无法读取工作目录')
      partial = true
    }
  }
  return { files, partial }
}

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
