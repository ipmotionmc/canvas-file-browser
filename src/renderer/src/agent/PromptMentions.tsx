import { useLayoutEffect, useRef, type RefObject } from 'react'
import { mentionParts, type AgentReference } from '@core/agent'

/** Behind the prompt's transparent background, each mentioned file is drawn as a chip under its own text.
 * The textarea keeps typing, IME, the @ picker and undo; this layer only paints. */
export function PromptMentions({ text, references, input }: { text: string; references: AgentReference[]; input: RefObject<HTMLTextAreaElement | null> }) {
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const field = input.current, back = layer.current
    if (!field || !back) return
    // Copy the textarea's own metrics, whatever stylesheet set them, so every line wraps at the same place.
    const style = getComputedStyle(field)
    for (const key of ['font', 'lineHeight', 'letterSpacing', 'wordSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'textIndent', 'tabSize'] as const)
      back.style[key] = style[key]
    back.style.borderStyle = 'solid'
    back.style.borderColor = 'transparent'
    const follow = () => { back.scrollTop = field.scrollTop }
    follow()
    field.addEventListener('scroll', follow)
    return () => field.removeEventListener('scroll', follow)
  })
  const parts = references.length ? mentionParts(text, references) : []
  if (!parts.some(part => part.file)) return null
  return <div ref={layer} className="agent-prompt-mentions" aria-hidden>
    {parts.map(part => part.file
      ? <mark key={part.from} data-kind={part.file.kind}>{part.text}</mark>
      : part.text)}
    {/* A trailing line break needs a character after it to take up its line, as it does in the textarea. */}
    {'​'}
  </div>
}
