import { useEffect, useRef, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { phone } from '../sources/runtime'

/** A phone in the hand. A tablet has room for the panes of the desktop and keeps them. */
const narrow = window.matchMedia('(max-width: 690px)')
export const isMobile = () => phone && narrow.matches
export const useMobile = () => useSyncExternalStore(change => { narrow.addEventListener('change', change); return () => narrow.removeEventListener('change', change) }, isMobile)

/** Runs a change of page the way a phone shows it: a page comes in from the right, and leaves the way it came. */
export function turn(way: 'in' | 'out', change: () => void) {
  if (!isMobile() || !document.startViewTransition || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce') return change()
  const root = document.documentElement
  root.dataset.turn = way
  const { finished } = document.startViewTransition(() => flushSync(change))
  void finished.catch(() => {}).then(() => { if (root.dataset.turn === way) delete root.dataset.turn })
}

// What the system's own "back" closes: the edge swipe of iOS, the gesture or button of Android. Each open page or
// sheet is one step in the browser's history. The history moves later than the interface, so it is brought in line afterwards.
type Step = { close: () => void; /** It may ask first and stay, so nothing slides away. */ still?: boolean }
const steps: Step[] = []
/** `base` is where this page was loaded, which can be in the middle of what was open before a reload. */
let base = Number(history.state?.bohu) || 0, depth = 0, moving: ReturnType<typeof setTimeout> | undefined, due: ReturnType<typeof setTimeout> | undefined
function align() {
  clearTimeout(due)
  due = setTimeout(() => {
    if (moving || depth === steps.length) return
    if (depth > steps.length) {
      // Should the browser ignore it, the next change tries again.
      moving = setTimeout(() => { moving = undefined }, 600)
      return history.go(steps.length - depth)
    }
    while (depth < steps.length) history.pushState({ bohu: base + ++depth }, '')
  }, 0)
}
function step(close: () => void, still?: boolean) {
  const item: Step = { close, still }
  steps.push(item); align()
  return () => { const at = steps.indexOf(item); if (at >= 0) { steps.splice(at, 1); align() } }
}
if (phone) {
  window.addEventListener('popstate', event => {
    const at = Number(event.state?.bohu) || 0
    // Further back than this page began. Nothing of it is open there.
    if (at < base) base = at
    depth = at - base
    if (moving) { clearTimeout(moving); moving = undefined }
    else while (steps.length > depth) {
      const { close, still } = steps.pop()!
      // The browser may already have shown the page leaving, under the finger.
      if (still || (event as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) close()
      else turn('out', close)
    }
    align()
  })
}
/** Leaves the page or sheet on top, exactly as the system's own gesture does. */
export const goBack = () => { if (depth) history.back(); else { const top = steps.pop(); if (top?.still) top.close(); else if (top) turn('out', top.close) } }

export function useBack(open: boolean, close: () => void, still?: boolean) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => phone && open ? step(() => latest.current(), still) : undefined, [open])
}
/** The same for something with several levels, such as folders in folders. */
export function useBackLevels(levels: number, close: () => void) {
  const latest = useRef(close), leave = useRef<(() => void)[]>([])
  latest.current = close
  useEffect(() => {
    if (!phone) return
    const open = leave.current
    while (open.length > levels) open.pop()!()
    while (open.length < levels) open.push(step(() => { open.pop(); latest.current() }))
  }, [levels])
  useEffect(() => () => { for (const end of leave.current.splice(0)) end() }, [])
}
