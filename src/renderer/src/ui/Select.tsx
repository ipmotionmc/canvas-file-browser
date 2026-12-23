import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import './select.css'

type Value = string | number
type Choice<T extends Value> = { value: T; label: string; shortLabel?: string; lang?: string }
interface Props<T extends Value> {
  id?: string
  className?: string
  trigger?: ReactNode
  label: string
  title?: string
  disabled?: boolean
  value: T
  options: readonly Choice<T>[]
  onChange: (value: T) => void
}

// Capture-phase shortcuts in the canvas and editors must leave the first Esc to the picker.
export function inOpenSelect(event: globalThis.KeyboardEvent) {
  return (event.target as HTMLElement | null)?.closest?.('.ui-select[aria-expanded=true],.agent-menu')
}

// The trigger already has an accessible name. Use a non-label container for the row:
// a wrapping label forwards clicks on empty space back to the button after outside dismissal.
export function Select<T extends Value>({
  label,
  value,
  options,
  onChange,
  disabled,
  id,
  className,
  title,
  trigger,
}: Props<T>) {
  const listId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef({ term: '', time: 0 })
  const index = options.findIndex((option) => option.value === value)
  const selected = options[index]
  const [cursor, setCursor] = useState<number | null>(null)
  const unavailable = disabled || !options.length
  const open = cursor !== null && !unavailable
  const active = Math.min(cursor ?? 0, options.length - 1)
  function close() {
    setCursor(null)
    search.current.term = ''
  }
  function choose(i: number) {
    close()
    if (options[i] && options[i].value !== value) onChange(options[i].value)
  }

  useLayoutEffect(() => {
    if (!open) {
      if (unavailable) close()
      return
    }
    const anchor = button.current!,
      menu = list.current!
    // The top layer escapes scroll clips while keeping the list inside its dialog.
    menu.showPopover?.()
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) {
        close()
        return
      }
      const gap = 5,
        edge = 8
      menu.style.minWidth = Math.min(innerWidth - edge * 2, Math.max(rect.width, 148)) + 'px'
      const above = rect.top - edge - gap,
        below = innerHeight - rect.bottom - edge - gap
      const up = below < Math.min(menu.scrollHeight + 2, 300) && above > below
      menu.style.maxHeight = Math.max(0, Math.min(300, up ? above : below)) + 'px'
      menu.style.left =
        Math.round(Math.max(edge, Math.min(rect.left, innerWidth - menu.offsetWidth - edge))) + 'px'
      menu.style.top = Math.round(up ? rect.top - menu.offsetHeight - gap : rect.bottom + gap) + 'px'
      menu.dataset.side = up ? 'above' : 'below'
    }
    const outside = (e: Event) => {
      if (!anchor.contains(e.target as Node) && !menu.contains(e.target as Node)) close()
    }
    const scroll = (e: Event) => {
      if (e.target !== menu) place()
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(menu)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside, true)
    window.addEventListener('blur', close)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside, true)
      window.removeEventListener('blur', close)
      if (menu.isConnected) menu.hidePopover?.()
    }
  }, [open, unavailable])

  useLayoutEffect(() => {
    const menu = list.current,
      row = menu?.children[active] as HTMLElement | undefined
    if (!menu || !row) return
    if (row.offsetTop < menu.scrollTop + 4) menu.scrollTop = row.offsetTop - 4
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight - 4)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight + 4
  }, [active, open])

  function key(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Tab') {
      close()
      return
    }
    if (e.key === 'Escape' && !open) return
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.stopPropagation()
      e.preventDefault()
      if (e.key === 'ArrowUp') close()
      else setCursor(Math.max(0, index))
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    e.stopPropagation()
    const start = Math.max(0, index)
    switch (e.key) {
      case 'Escape':
        close()
        break
      case 'Enter':
      case ' ':
        if (!e.repeat) {
          if (open) choose(active)
          else setCursor(start)
        }
        break
      case 'ArrowUp':
        setCursor(open ? Math.max(0, active - 1) : start)
        break
      case 'ArrowDown':
        setCursor(open ? Math.min(options.length - 1, active + 1) : start)
        break
      case 'Home':
        setCursor(0)
        break
      case 'End':
        setCursor(options.length - 1)
        break
      default: {
        if (e.key.length !== 1) return
        const s = search.current
        s.term = (e.timeStamp - s.time < 650 ? s.term : '') + e.key.toLocaleLowerCase()
        s.time = e.timeStamp
        const match = options.findIndex((o) => o.label.toLocaleLowerCase().startsWith(s.term))
        if (match >= 0) setCursor(match)
      }
    }
    e.preventDefault()
  }

  return (
    <>
      <button
        type="button"
        ref={button}
        id={id}
        role="combobox"
        className={'ui-select ' + (className ?? '')}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? listId + '-' + active : undefined}
        disabled={unavailable}
        data-value={value}
        data-default={index === 0}
        title={title ?? selected?.label}
        onKeyDown={key}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          if (open) close()
          else setCursor(Math.max(0, index))
        }}
      >
        {trigger ?? (
          <>
            <span lang={selected?.lang}>{selected?.shortLabel ?? selected?.label ?? value}</span>
            <ChevronDown aria-hidden="true" />
          </>
        )}
      </button>
      {open && (
        <div
          ref={list}
          popover="manual"
          id={listId}
          className="ui-select-list"
          role="listbox"
          aria-label={label}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          {options.map((option, i) => (
            <div
              role="option"
              id={listId + '-' + i}
              key={option.value}
              lang={option.lang}
              aria-selected={index === i}
              data-value={option.value}
              data-active={i === active}
              onPointerMove={(e) => {
                if (e.pointerType === 'mouse' && active !== i) setCursor(i)
              }}
              onClick={() => choose(i)}
            >
              {option.label}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
