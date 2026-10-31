export interface PathSegment { name: string; path: string }

/** Keep native names intact: a backslash is a valid filename character on POSIX. */
export function splitFilePath(path: string, windows = false): PathSegment[] {
  const root = windows
    ? path.match(/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+(?:[\\/]|$))/)?.[0] ?? ''
    : path.startsWith('/') ? '/' : ''
  const segments: PathSegment[] = root ? [{ name: root, path: root }] : []
  const pattern = windows ? /[^\\/]+/g : /[^/]+/g
  for (const part of path.slice(root.length).matchAll(pattern)) {
    segments.push({ name: part[0], path: path.slice(0, root.length + part.index! + part[0].length) })
  }
  return segments
}
