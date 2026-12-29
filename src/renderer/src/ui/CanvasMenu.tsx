import { useT } from '../preferences/i18n'
import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Upload, ArrowDownToLine, AudioLines, Film, ImageIcon, CornerLeftUp, AtSign, ChevronRight, ClipboardPaste, CodeXml, Copy, Ellipsis, ExternalLink, FilePlus2,
  FileText, FolderOpen, FolderPlus, FolderSearch, GalleryHorizontal, Group, Info, LayoutGrid, Link,
  MessageSquarePlus, Minimize, PenLine, RefreshCw, Scissors, Eye, Table2, Trash2, Ungroup,
  Type, SquareDashed, Heading, AlignStartVertical, AlignStartHorizontal, AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween, X, type LucideIcon,
} from 'lucide-react'
import type { MenuItem } from '@core/types'
import { fileMenuShortcut } from './fileMenu'
import { popupMenu } from '../sources/cloud'
import { isMobile } from '../mobile/nav'
import { MenuSheet } from '../mobile/MenuSheet'
import './canvasMenu.css'

const icons: Record<string, LucideIcon> = {
  'move-up': CornerLeftUp, group: FolderPlus, 'clear-selection': X, 'align-left': AlignStartVertical, 'align-top': AlignStartHorizontal,
  'align-horizontal': AlignHorizontalSpaceBetween, 'align-vertical': AlignVerticalSpaceBetween,
  'note:text': Type, 'note:section': SquareDashed, 'note:around': Heading,
  upload: Upload, folder: FolderPlus, 'add:image': ImageIcon, 'add:video': Film, 'add:audio': AudioLines, 'new-file': FilePlus2, mkdir: FolderPlus, 'agent-session': MessageSquarePlus,
  'agent-reference': AtSign, preview: Eye, enter: FolderOpen, open: ExternalLink, reveal: FolderSearch,
  'copy-files': Copy, cut: Scissors, paste: ClipboardPaste, 'copy-path': Link, rename: PenLine, trash: Trash2,
  layout: LayoutGrid, arrange: Group, gallery: GalleryHorizontal, compact: Minimize, dissolve: Ungroup,
  details: Info, refresh: RefreshCw, more: Ellipsis, 'new:storyboard': Table2, 'new:csv': Table2,
  'new:javascript': CodeXml, 'new:json': CodeXml, 'new:python': CodeXml, 'new:empty': FilePlus2, 'new:text': FileText,
}
type Command = Exclude<MenuItem, { type: 'separator' }>
type Point = { x: number; y: number }
type Options = Point & { /** What it is about. Only a sheet, which is away from it, has to say so. */ title?: string; items: MenuItem[]; mac: boolean; desktop: boolean }
type Branch = { button: HTMLButtonElement; command: Command }

function shortcut(value: string, mac: boolean) {
  if (value === 'Space') return '空格'
  if (!mac) return value.replace('CmdOrCtrl', 'Ctrl')
  const symbols: Record<string, string> = { Shift: '⇧', CmdOrCtrl: '⌘', Cmd: '⌘', Alt: '⌥', Backspace: '⌫', Enter: '↩' }
  return value.split('+').map(key => symbols[key] ?? key).join('')
}

function position(menu: HTMLElement, x: number, y: number, anchor?: DOMRect) {
  const { offsetWidth: width, offsetHeight: height } = menu
  if (anchor) {
    x = anchor.right + 5
    if (x + width > innerWidth - 6) x = anchor.left - width - 5
    y = anchor.top - 5
  }
  menu.style.left = Math.max(6, Math.min(x, innerWidth - width - 6)) + 'px'
  menu.style.top = Math.max(6, Math.min(y, innerHeight - height - 6)) + 'px'
}

function CanvasMenu({ items, x, y, mac, desktop, close }: Options & { close: (id: string | null) => void }) {
  const tr = useT()
  const main = useRef<HTMLDivElement>(null)
  const sub = useRef<HTMLDivElement>(null)
  const [branch, setBranch] = useState<Branch | null>(null)
  const hover = useRef<number>(undefined)
  const focusChild = useRef(false)
  const cancelHover = () => window.clearTimeout(hover.current)
  function open(next: Branch | null, keyboard = false) {
    cancelHover()
    focusChild.current = keyboard
    setBranch(next)
  }
  useLayoutEffect(() => {
    position(main.current!, x, y)
    main.current!.focus({ preventScroll: true })
    const dismiss = () => close(null)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      cancelHover()
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [x, y, close])
  useLayoutEffect(() => {
    if (!branch || !sub.current) return
    position(sub.current, x, y, branch.button.getBoundingClientRect())
    if (focusChild.current) sub.current.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [branch, x, y])

  useLayoutEffect(() => {
    function key(event: KeyboardEvent) {
      event.stopImmediatePropagation()
      const child = sub.current?.contains(document.activeElement)
      const panel = child ? sub.current! : main.current!
      const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const current = buttons[at]
      const k = event.key
      cancelHover()
      const action = fileMenuShortcut(items, event, mac)
      if (action && !(current && (k === 'Enter' || k === ' '))) {
        if (!event.repeat) close(action)
      } else if (k === 'Escape' || k === 'ArrowLeft') {
        if (branch) { branch.button.focus(); open(null) }
        else if (k === 'Escape') close(null)
      } else if (k === 'Tab') close(null)
      else if (k === 'ArrowRight' && current?.hasAttribute('aria-haspopup')) current.click()
      else if (k === 'Enter' || k === ' ') current?.click()
      else if (['Home','End','ArrowUp','ArrowDown'].includes(k)) {
        if (!child) open(null)
        const last = buttons.length - 1
        const next = k === 'Home' ? 0 : k === 'End' ? last : k === 'ArrowUp' ? (at <= 0 ? last : at - 1) : (at === last ? 0 : at + 1)
        buttons[next]?.focus()
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [branch, close, items, mac])

  function rows(list: MenuItem[], nested = false) {
    return list.map((item, i) => {
      if ('type' in item) return <hr key={i} />
      const label = tr(item.label)
      const Mark = item.id === 'open' && !desktop ? ArrowDownToLine : icons[item.id] ?? FileText
      const active = branch?.command === item
      return <button type="button" role="menuitem" tabIndex={-1} disabled={item.enabled === false}
        key={item.id} data-command={item.id} title={item.id === 'dissolve' ? tr('解散分组，内容移至上级目录') : item.id === 'paste' ? label : undefined}
        aria-haspopup={item.submenu ? 'menu' : undefined} aria-expanded={item.submenu ? active : undefined}
        onPointerEnter={event => {
          cancelHover()
          if (nested || event.pointerType !== 'mouse' || active) return
          const button = event.currentTarget
          if (branch || item.submenu) hover.current = window.setTimeout(() => {
            if (sub.current?.contains(document.activeElement)) main.current?.focus({ preventScroll: true })
            open(item.submenu && !button.disabled ? { button, command: item } : null)
          }, 150)
        }}
        onClick={event => item.submenu ? open({ command: item, button: event.currentTarget }, true) : close(item.id)}>
        <Mark aria-hidden="true" /><span>{label}</span>
        {item.submenu ? <ChevronRight /> : item.accelerator && <kbd>{tr(shortcut(item.accelerator, mac))}</kbd>}
      </button>
    })
  }
  return <div className="canvas-menu-layer" onContextMenu={event => event.preventDefault()}
    onPointerDown={event => { if (event.target === event.currentTarget) close(null) }}>
    <div ref={main} className="canvas-menu" role="menu" tabIndex={-1} aria-label={tr('画布操作')}
      onScroll={() => open(null)}>{rows(items)}</div>
    {branch?.command.submenu && <div className="canvas-menu" role="menu" ref={sub} aria-label={tr(branch.command.label)}
      onPointerEnter={cancelHover}>{rows(branch.command.submenu, true)}</div>}
  </div>
}

let dismissPrevious: (() => void) | undefined

/** Scoped to file actions. Other desktop menus keep their native host behavior. */
export function showCanvasMenu(options: Options) {
  dismissPrevious?.()
  return new Promise<string | null>(resolve => {
    const previous = document.activeElement
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container), sheet = isMobile()
    let done = false
    function close(id: string | null) {
      if (!container.isConnected || done) return
      done = true
      dismissPrevious = undefined
      // The choice counts at once, while the sheet is still on its way out.
      if (sheet) { setTimeout(() => { root.unmount(); container.remove() }, 200); return resolve(id) }
      root.unmount()
      container.remove()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
      resolve(id)
    }
    dismissPrevious = () => close(null)
    root.render(sheet ? <MenuSheet about={options.title} items={options.items} icons={icons} close={close} /> : <CanvasMenu {...options} close={close} />)
  })
}

/** The menus of buttons. In a hand they are sheets like all others; a tablet shows them where the button is. */
export const showPopup = (items: MenuItem[], x: number, y: number) =>
  isMobile() ? showCanvasMenu({ items, x, y, mac: false, desktop: false }) : popupMenu(items, x, y)
