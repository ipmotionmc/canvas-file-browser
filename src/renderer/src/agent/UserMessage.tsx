import { useT } from '../preferences/i18n'
import { ChevronDown } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** Measure the uncut body so wrapping, markdown and pane resizing all count. */
export function UserMessage({ children, references }: { children: ReactNode; references?: ReactNode }) {
  const tr = useT()
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [expanded, setExpanded] = useState(false)

  useLayoutEffect(() => {
    const el = body.current!
    const measure = () => {
      if (el.clientWidth) setLong(el.offsetHeight > 6 * parseFloat(getComputedStyle(el).lineHeight) + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return <article className="agent-message user">
    {references}
    <div id={id} className="prompt-clip" data-folded={long && !expanded}
      onFocusCapture={() => { if (long) setExpanded(true) }}>
      <div className="prompt-body" ref={body}>{children}</div>
    </div>
    {long && <button className="prompt-toggle" aria-expanded={expanded} aria-controls={id}
      type="button" onClick={event => {
        const article = event.currentTarget.closest('article')!
        const feed = article.closest('.agent-messages')
        if (expanded && feed && article.getBoundingClientRect().top < feed.getBoundingClientRect().top) {
          article.scrollIntoView({ block: 'start' })
        }
        setExpanded(!expanded)
      }}>
      {expanded ? tr('收起') : tr('展开全文')}<ChevronDown />
    </button>}
  </article>
}
