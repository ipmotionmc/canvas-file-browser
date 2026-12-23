import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'

/** A panel in the top layer, so it is not clipped by its scrolling parent. The owner handles Escape. */
export function Popover({ anchor, close, className, label, role = 'dialog', children }: {
  anchor: RefObject<HTMLElement | null>
  close: () => void
  className?: string
  label: string
  role?: 'dialog' | 'menu'
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const latest = useRef(close)
  latest.current = close
  useLayoutEffect(() => {
    const el = panel.current!, target = anchor.current
    if (!target) return
    el.showPopover?.()
    const place = () => {
      const rect = target.getBoundingClientRect(), gap = 8, edge = 10
      const above = rect.top - gap - edge, below = innerHeight - rect.bottom - gap - edge
      const up = above >= Math.min(el.scrollHeight, 420) || above > below
      el.style.maxHeight = Math.max(120, up ? above : below) + 'px'
      el.style.left = Math.round(Math.max(edge, Math.min(rect.left, innerWidth - el.offsetWidth - edge))) + 'px'
      el.style.top = Math.round(up ? rect.top - gap - el.offsetHeight : rect.bottom + gap) + 'px'
    }
    const outside = (event: Event) => {
      if (!target.contains(event.target as Node) && !el.contains(event.target as Node)) latest.current()
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    observer.observe(target)
    window.addEventListener('resize', place)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('pointerdown', outside, true)
      if (el.isConnected) el.hidePopover?.()
    }
  }, [anchor])
  return <div ref={panel} popover="manual" role={role} aria-label={label} className={'ui-popover ' + (className ?? '')}>{children}</div>
}
