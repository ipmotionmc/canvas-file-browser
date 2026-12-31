import { promptReferences, referenceNumber } from '@core/seed'
import type { MediaReference } from '../contracts'

export function referencePrompt(prompt: string, refs: MediaReference[], frames = false) {
  // Every user-visible path is mapped explicitly; the provider need not fetch local paths.
  const labels = { image: 'Image', video: 'Video', audio: 'Audio' }
  const name = (index: number) => frames ? (index ? 'the last frame' : 'the first frame')
    : labels[refs[index].kind] + ' ' + referenceNumber(refs, index)
  const mapping = refs
    .map(
      (r, i) =>
        `${r.relativePath} = ${name(i)}${r.purpose ? ' (' + r.purpose + ')' : ''}`
    )
    .join('\n')
  const declared = refs.map((r) => ({ kind: r.kind, path: r.relativePath.replaceAll('\\', '/') }))
  let resolved = prompt
  for (const { start, end, index } of promptReferences(prompt, declared).reverse()) {
    if (prompt[start] !== '@') continue
    resolved =
      resolved.slice(0, start) +
      name(index) +
      resolved.slice(end)
  }
  return resolved + (mapping ? '\n\nAttached reference mapping (in attachment order):\n' + mapping : '')
}

/** For the generation service, which names each reference the model's way: the nth attached file mentioned with @ becomes ⟦n⟧. */
export function promptTemplate(prompt: string, refs: MediaReference[]) {
  const declared = refs.map((r) => ({ kind: r.kind, path: r.relativePath.replaceAll('\\', '/') }))
  // Brackets the user typed are not marks.
  let text = prompt.replace(/[⟦⟧]/g, (c) => (c === '⟦' ? '[' : ']'))
  for (const { start, end, index } of promptReferences(prompt, declared).reverse()) {
    if (prompt[start] !== '@') continue
    text = text.slice(0, start) + '⟦' + (index + 1) + '⟧' + text.slice(end)
  }
  return { prompt: text, template: true, notes: refs.map((r) => ({ name: r.relativePath, ...(r.purpose && { purpose: r.purpose }) })) }
}
