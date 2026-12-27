import { mentionParts, type AgentReference } from '@core/agent'

type Move = { text?: string; caret: number }

type Key = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & { currentTarget: Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd'> }

/** Keys treat a mention as one character: Backspace and Delete remove it whole, arrows step over it. */
export function mentionKey(event: Key, text: string, references: AgentReference[]): Move | undefined {
  if (event.metaKey || event.ctrlKey || event.altKey || !references.length) return
  const field = event.currentTarget
  const start = field.selectionStart, end = field.selectionEnd
  const mentions = mentionParts(text, references).filter(part => part.file)
  if (!mentions.length) return
  if (event.key === 'Backspace' || event.key === 'Delete') {
    let from = start, to = end
    if (start === end) {
      const hit = mentions.find(m => event.key === 'Backspace' ? m.from < start && start <= m.to : m.from <= start && start < m.to)
      if (!hit) return
      from = hit.from; to = hit.to
    } else {
      // A selection that cuts into a mention takes all of it.
      for (const m of mentions) {
        if (m.from < from && from < m.to) from = m.from
        if (m.from < to && to < m.to) to = m.to
      }
      if (from === start && to === end) return
    }
    // Leave one space between the words the mention separated.
    if (text[to] === ' ' && (from === 0 || text[from - 1] === ' ' || text[from - 1] === '\n')) to++
    return { text: text.slice(0, from) + text.slice(to), caret: from }
  }
  if (start !== end || event.shiftKey) return
  if (event.key === 'ArrowLeft') {
    const hit = mentions.find(m => m.from < start && start <= m.to)
    return hit && { caret: hit.from }
  }
  if (event.key === 'ArrowRight') {
    const hit = mentions.find(m => m.from <= start && start < m.to)
    return hit && { caret: hit.to }
  }
}

/** A click inside a mention puts the cursor after it, never between its letters. */
export function outOfMention(field: Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd' | 'value' | 'setSelectionRange'>, references: AgentReference[]) {
  const at = field.selectionStart
  if (at !== field.selectionEnd || !references.length) return
  const hit = mentionParts(field.value, references).find(m => m.file && m.from < at && at < m.to)
  if (hit) field.setSelectionRange(hit.to, hit.to)
}

/** The text without its mentions of one file, as if each had been deleted with Backspace. */
export function withoutMention(text: string, references: AgentReference[], path: string) {
  const hits = mentionParts(text, references).filter(part => part.file?.path === path)
  for (const hit of hits.reverse()) {
    let to = hit.to
    if (text[to] === ' ' && (hit.from === 0 || text[hit.from - 1] === ' ' || text[hit.from - 1] === '\n')) to++
    text = text.slice(0, hit.from) + text.slice(to)
  }
  return text
}
