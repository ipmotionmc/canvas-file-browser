import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ScrollFollow } from './scrollFollow'

export function useChatScrollFollow() {
  const scroll = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null)
  const controller = useRef(new ScrollFollow())
  const [following, setFollowing] = useState(true)
  const sync = () => setFollowing(controller.current.following)
  const atBottom = () => { const e = scroll.current; return !!e && e.scrollHeight - e.clientHeight - e.scrollTop <= 24 }
  const follow = useCallback(() => {
    const e = scroll.current
    if (e && controller.current.following) {
      // Streaming updates must settle immediately; smooth scrolling emits
      // intermediate events and can never catch up with a growing transcript.
      e.scrollTo({ top: e.scrollHeight, behavior: 'instant' })
    }
  }, [])
  useLayoutEffect(follow)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(follow)
    if (scroll.current) observer.observe(scroll.current)
    if (content.current) observer.observe(content.current)
    return () => observer.disconnect()
  }, [follow])
  const interact = () => { controller.current.interact(performance.now()); sync() }
  const resume = () => { controller.current.resume(); sync(); follow() }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button,summary,input,textarea,select')) return
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
      // Let the focused transcript scroll, without seeking or pausing playback.
      event.stopPropagation(); interact()
      if (['End', 'ArrowDown', 'PageDown', ' '].includes(event.key) && atBottom()) resume()
    }
  }
  return { scroll, content, following, resume, events: {
    onWheel: (event: React.WheelEvent<HTMLDivElement>) => { controller.current.wheel(event.deltaY, atBottom(), performance.now()); sync() },
    onPointerDown: interact,
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => { if (event.buttons) interact() },
    onKeyDown,
    onScroll: () => {
      const selection = window.getSelection()
      const selecting = !!selection?.toString() && !!selection.anchorNode && !!scroll.current?.contains(selection.anchorNode)
      controller.current.scrolled(atBottom(), selecting, performance.now()); sync()
    },
  } }
}
