import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { mentionParts, type AgentReference } from '@core/agent'
import { ImagePeek } from './PromptImages'

/** Behind the prompt's transparent background, each mentioned file is drawn as a chip under its own text.
 * The textarea keeps typing, IME, the @ picker and undo; this layer only paints.
 * Resting the pointer on a picture's chip shows the picture above it. */
export function PromptMentions({ text, references, input, image }: {
  text: string; references: AgentReference[]; input: RefObject<HTMLTextAreaElement | null>
  image?: (file: AgentReference) => string | undefined
}) {
  const layer = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState<{ src: string; left: number; top: number } | null>(null)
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
    const follow = () => { back.scrollTop = field.scrollTop; setPeek(null) }
    back.scrollTop = field.scrollTop
    field.addEventListener('scroll', follow)
    return () => field.removeEventListener('scroll', follow)
  })
  const parts = references.length ? mentionParts(text, references) : []
  const pictured = !!image && parts.some(part => part.file && image(part.file))
  useEffect(() => {
    const field = input.current
    if (!field || !pictured) { setPeek(null); return }
    // The chips sit under the textarea, so the pointer is matched against where they are drawn.
    const move = (event: MouseEvent) => {
      const back = layer.current
      if (!back) return
      for (const mark of back.querySelectorAll<HTMLElement>('mark[data-image]')) {
        const hit = Array.from(mark.getClientRects()).find(r => event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom)
        if (!hit) continue
        const src = mark.dataset.image!
        setPeek(current => current?.src === src && current.left === hit.left && current.top === hit.top ? current : { src, left: hit.left, top: hit.top })
        return
      }
      setPeek(null)
    }
    const leave = () => setPeek(null)
    field.addEventListener('mousemove', move)
    field.addEventListener('mouseleave', leave)
    field.addEventListener('keydown', leave)
    return () => { field.removeEventListener('mousemove', move); field.removeEventListener('mouseleave', leave); field.removeEventListener('keydown', leave) }
  }, [input, pictured])
  if (!parts.some(part => part.file)) return null
  return <>
    <div ref={layer} className="agent-prompt-mentions" aria-hidden>
      {parts.map(part => part.file
        ? <mark key={part.from} data-kind={part.file.kind} data-image={image?.(part.file)}>{part.text}</mark>
        : part.text)}
      {/* A trailing line break needs a character after it to take up its line, as it does in the textarea. */}
      {'​'}
    </div>
    {peek && <ImagePeek src={peek.src} at={peek} />}
  </>
}
