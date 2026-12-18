import { promptReferences, referenceNumber } from '@core/seed'
import type { MediaReference } from '../contracts'

export function referencePrompt(prompt: string, refs: MediaReference[]) {
  // Every user-visible path is mapped explicitly; the provider need not fetch local paths.
  const labels = { image: 'Image', video: 'Video', audio: 'Audio' }
  const mapping = refs
    .map(
      (r, i) =>
        `${r.relativePath} = ${labels[r.kind]} ${referenceNumber(refs, i)}${r.purpose ? ' (' + r.purpose + ')' : ''}`
    )
    .join('\n')
  const declared = refs.map((r) => ({ kind: r.kind, path: r.relativePath.replaceAll('\\', '/') }))
  let resolved = prompt
  for (const { start, end, index } of promptReferences(prompt, declared).reverse()) {
    if (prompt[start] !== '@') continue
    resolved =
      resolved.slice(0, start) +
      labels[refs[index].kind] +
      ' ' +
      referenceNumber(refs, index) +
      resolved.slice(end)
  }
  return resolved + (mapping ? '\n\nAttached reference mapping (in attachment order):\n' + mapping : '')
}
