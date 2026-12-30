import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { TimelineRow } from './timeline'

const PAGE = 40, SEEK = 20, MOST = 120

/** Where a page that ends before `end` begins. It starts with a user's message when one is close, so no answer appears without its question. */
export function pageStart(rows: readonly TimelineRow[], end: number) {
  const from = end - PAGE
  if (from <= 0) return 0
  for (let i = from; i > Math.max(0, from - SEEK); i--) {
    const row = rows[i]
    if (row.kind === 'message' && row.message.role === 'user' && !row.message.steering) return i
  }
  return from
}

/** Where the shown part begins once more has arrived at its end. Without this a conversation that stays open keeps every row it
 * ever showed, and each letter typed below it takes longer. */
export function trimmedStart(rows: readonly TimelineRow[], start: number) {
  return rows.length - start > MOST ? pageStart(rows, rows.length) : start
}

/** Show the latest part of a conversation and add earlier pages as the person scrolls up, without moving what they are reading.
 * Someone at the latest message, which `following` tells, keeps only the latest part. */
export function useEarlierRows(rows: readonly TimelineRow[], wanted = -1, following?: RefObject<boolean>) {
  const [from, setFrom] = useState(() => pageStart(rows, rows.length))
  const more = useRef<HTMLButtonElement>(null)
  const kept = useRef<{ box: HTMLElement; row: Element; top: number } | undefined>(undefined)
  const start = Math.min(from, Math.max(0, rows.length - 1))
  const latest = useRef({ rows, start })
  latest.current = { rows, start }
  const show = useCallback((next: number) => {
    const box = more.current?.closest<HTMLElement>('.agent-messages')
    // Hold on to a row the person can see. Heights elsewhere may still change as pictures arrive.
    const edge = box?.getBoundingClientRect().top ?? 0
    const row = box && Array.from(box.children).find(child => child !== more.current && child.getBoundingClientRect().bottom > edge)
    if (box && row) kept.current = { box, row, top: row.getBoundingClientRect().top }
    setFrom(next)
  }, [])
  // Only as rows arrive, so a page the person asked for is never taken away at once.
  useLayoutEffect(() => { if (following?.current && wanted < 0) setFrom(trimmedStart(rows, latest.current.start)) }, [rows.length])
  const earlier = useCallback(() => show(pageStart(latest.current.rows, latest.current.start)), [show])
  useLayoutEffect(() => {
    const place = kept.current
    if (!place) return
    kept.current = undefined
    if (place.row.isConnected) place.box.scrollTop += place.row.getBoundingClientRect().top - place.top
  }, [from])
  // Something on the canvas points at an earlier message, so bring it in.
  useEffect(() => { if (wanted >= 0 && wanted < latest.current.start) show(pageStart(latest.current.rows, wanted + 1)) }, [wanted, show])
  useEffect(() => {
    const button = more.current
    if (!button || !start) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) earlier() },
      { root: button.closest('.agent-messages'), rootMargin: '500px 0px 0px' })
    observer.observe(button)
    return () => observer.disconnect()
  }, [start, earlier])
  return { start, more, earlier }
}
