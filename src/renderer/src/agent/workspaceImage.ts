import { fileTypeOf } from '@core/types'

/** Resolve an image inside this conversation's directory. Remote and outside addresses stay inert. */
export function workspaceImage(target: string, cwd: string, label: string, url: (kind: 'local', path: string) => string = (kind, path) => 'cfb://' + kind + '/' + path) {
  let path = target.replace(/^<|>$/g, '').replace(/^file:\/\//i, '')
  try { path = decodeURIComponent(path) } catch { /* A literal percent sign. */ }
  path = path.replace(/\\/g, '/')
  const base = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  if (!path.startsWith(base + '/')) {
    if (/^(\/|[a-z][a-z\d+.-]*:)/i.test(path)) return
    path = base + '/' + path.replace(/^(?:\.\/)+/, '')
  }
  if (path.split('/').includes('..') || fileTypeOf(path) !== 'image') return
  return { src: url('local', encodeURIComponent(path)), label, path }
}
