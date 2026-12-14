import { IGNORED_DIRS, type Entry } from './types'

export const defaultHiddenFolders = [...IGNORED_DIRS]

export function folderName(value: unknown) {
  if (typeof value !== 'string') return ''
  const name = value.trim().normalize('NFC')
  return name.length <= 255 && !name.startsWith('.') && !/[/\\*?\x00-\x1f]/.test(name) ? name : ''
}

export function parseHiddenFolders(value: unknown): string[] {
  if (!Array.isArray(value)) return [...defaultHiddenFolders]
  return [...new Set(value.map(folderName).filter(Boolean))]
}

// Display rules never filter the host's listing used by moves, collisions or undo.
export function hiddenFolder(entry: Pick<Entry, 'kind' | 'name'>, names: ReadonlySet<string>) {
  return entry.kind === 'dir' && names.has(entry.name.normalize('NFC'))
}

export function hiddenInProject(path: string, kind: Entry['kind'], root: string, names: readonly string[]) {
  const prefix = root.replace(/[/\\]+$/, '') + (root.includes('\\') ? '\\' : '/')
  if (!path.startsWith(prefix)) return false
  const parts = path.slice(prefix.length).split(prefix.slice(-1))
  if (kind === 'file') parts.pop()
  return parts.some(part => names.includes(part.normalize('NFC')))
}
