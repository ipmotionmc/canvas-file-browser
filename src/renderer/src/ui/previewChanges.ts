import type { Entry } from '../../../core/types'

export interface PreviewState { files: Entry[]; index: number }

/** Keep the currently viewed file when siblings change; close if that file is gone. */
export function updatePreview(preview: PreviewState | null, previous: Entry, current: Entry | null): PreviewState | null {
  if (!preview) return null
  if (previous.kind === 'dir' && !previous.plugin && !current?.plugin && current?.path === previous.path) return preview
  let changed = false
  const separator = previous.path.includes('\\') ? '\\' : '/'
  const prefix = previous.path.endsWith(separator) ? previous.path : previous.path + separator
  const updated = preview.files.map(entry => {
    if (entry.path === previous.path) { changed = true; return current?.kind === 'dir' && !current.plugin ? null : current }
    if (previous.kind === 'dir' && entry.path.startsWith(prefix)) {
      changed = true
      return current ? { ...entry, path: current.path + separator + entry.path.slice(prefix.length) } : null
    }
    return entry
  })
  if (!changed) return preview
  const active = updated[preview.index]
  if (!active) return null
  const files = updated.filter((entry): entry is Entry => entry !== null)
  return { ...preview, files, index: files.indexOf(active) }
}
