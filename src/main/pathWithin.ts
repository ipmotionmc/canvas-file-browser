import { isAbsolute, relative, resolve, sep } from 'node:path'

export function pathWithin(root: string, path: string) {
  const rel = relative(root, resolve(path))
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}
