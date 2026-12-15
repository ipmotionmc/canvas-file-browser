import { basename, resolve } from 'node:path'
import { fileTypeOf } from '@core/types'
import type { AgentReference, ToolFiles } from '@core/agent'
import { pathWithin } from '../pathWithin'

/** Link code named in tool inputs. Never interpret stdout, evaluate shell
 * expressions or resolve an arbitrary file on disk for a suggested link. */
export function sourceReferences(
  root: string,
  input: ToolFiles,
  existing: ReadonlyMap<string, string>
): AgentReference[] {
  const cwd = typeof input.cwd === 'string' ? resolve(root, input.cwd) : root
  if (!pathWithin(root, cwd)) return []
  const paths = new Set<string>()
  function consider(value: string, structured: boolean) {
    if (paths.size >= 12 || typeof value !== 'string' || value.length > 2000 || fileTypeOf(value) !== 'code')
      return
    const path = resolve(cwd, value)
    if (pathWithin(root, path) && (structured || existing.has(path))) paths.add(path)
  }
  for (const path of input.paths ?? []) consider(path, true)
  if (typeof input.command === 'string') {
    const command = input.command
      .slice(0, 20000)
      .replace(/^\S*(?:sh|bash|zsh)\s+-[a-z]*c\s+(['"])([\s\S]*)\1$/, '$2')
    for (const m of command.matchAll(/"([^"\n]+)"|'([^'\n]+)'|[^\s'";&|<>()]+/gu))
      consider(m[1] ?? m[2] ?? m[0], false)
  }
  return Array.from(paths, (path) => ({ path, name: basename(path), kind: 'file' }))
}
