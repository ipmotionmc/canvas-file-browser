import { useT } from '../preferences/i18n'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft, ArrowLeftToLine, ArrowRight, ArrowRightToLine, Blocks, Check, CircleDot, CircleHelp, Clock, Cloud, CopyX, FileInput, FileOutput, Folder, Globe, History, List, LocateFixed, Play, Scan, Search,
  SlidersHorizontal, SquareX, StickyNote, Undo2,
  Upload, ArrowDownToLine, AudioLines, Film, ImageIcon, CornerLeftUp, AtSign, ChevronRight, ClipboardPaste, CodeXml, Copy, Ellipsis, ExternalLink, FilePlus2,
  FileText, FolderOpen, FolderPlus, FolderSearch, GalleryHorizontal, Group, Info, LayoutGrid, Link,
  MessageSquarePlus, Minimize, PenLine, RefreshCw, Scissors, Eye, Table2, Trash2, Ungroup,
  AlignStartVertical, AlignStartHorizontal, AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween, X, Captions, Share2, type LucideIcon,
} from 'lucide-react'
import type { MenuItem } from '@core/types'
import { fileMenuShortcut } from './fileMenu'
import { isMobile } from '../mobile/nav'
import { host, native } from '../sources/runtime'
import { MenuSheet } from '../mobile/MenuSheet'
import { PluginIcon, tintOf } from '../plugins/look'
import { usePlugins } from '../plugins/store'
import './canvasMenu.css'

const icons: Record<string, LucideIcon> = {
  'move-up': CornerLeftUp, group: FolderPlus, 'clear-selection': X, 'align-left': AlignStartVertical, 'align-top': AlignStartHorizontal,
  'align-horizontal': AlignHorizontalSpaceBetween, 'align-vertical': AlignVerticalSpaceBetween,
  upload: Upload, folder: FolderPlus, 'add:image': ImageIcon, 'add:video': Film, 'add:audio': AudioLines, 'new-file': FilePlus2, mkdir: FolderPlus, 'agent-session': MessageSquarePlus,
  share: Share2, transcript: Captions, 'agent-reference': AtSign, preview: Eye, enter: FolderOpen, open: ExternalLink, reveal: FolderSearch,
  'copy-files': Copy, cut: Scissors, paste: ClipboardPaste, 'copy-path': Link, rename: PenLine, trash: Trash2,
  layout: LayoutGrid, arrange: Group, gallery: GalleryHorizontal, compact: Minimize, dissolve: Ungroup,
  details: Info, refresh: RefreshCw, more: Ellipsis, 'new:storyboard': Table2, 'new:csv': Table2,
  'new:javascript': CodeXml, 'new:json': CodeXml, 'new:python': CodeXml, 'new:empty': FilePlus2, 'new:text': FileText,
  // The menus of buttons and rows. A key that ends in a colon goes for every id that starts with it.
  canvas: Scan, grid: LayoutGrid, list: List, settings: SlidersHorizontal, help: CircleHelp,
  back: ArrowLeft, forward: ArrowRight, origin: Undo2, 'edit-path': PenLine, search: Search, pick: FolderOpen, recent: Clock, notes: StickyNote, 'trash-bin': Trash2,
  blank: FolderPlus, close: X, others: SquareX, right: ArrowRightToLine, left: ArrowLeftToLine, all: CopyX, locate: LocateFixed, browser: Globe,
  document: FileText, images: ImageIcon, reference: AtSign, directory: FolderOpen, recording: History, history: History, toggle: CircleDot, resume: Play, export: FileOutput,
  'ancestor:': Folder, 'recent:': Folder, 'dir:': Folder, 'tab:': FileText, 'new:': FileText, 'plugin:': Blocks, 'project:': FolderPlus, 'chosen:': Cloud, 'open:': FileInput,
}
/** Recording is a menu of its own and part of another. */
const iconOf = (id: string): LucideIcon | undefined => icons[id] ?? icons[id.slice(0, id.indexOf(':') + 1)] ?? icons[id.replace(/^rec:/, '')]
const chosen = /\s*✓$/
type Command = Exclude<MenuItem, { type: string }>
type Point = { x: number; y: number }
type Options = Point & { /** What it is about. Only a sheet, which is away from it, has to say so. */ title?: string; /** What a menu that is not about the canvas is called for screen readers. */ label?: string; items: MenuItem[]; mac: boolean; desktop: boolean; /** A menu of a button or a row: as wide as its texts, which are translated already. */ popup?: boolean; /** Ends at this point instead of starting there. */ above?: boolean }
type Branch = { button: HTMLButtonElement; command: Command }

function shortcut(value: string, mac: boolean) {
  if (value === 'Space') return '空格'
  if (!mac) return value.replace('CmdOrCtrl', 'Ctrl')
  const symbols: Record<string, string> = { Shift: '⇧', CmdOrCtrl: '⌘', Cmd: '⌘', Alt: '⌥', Backspace: '⌫', Enter: '↩' }
  return value.split('+').map(key => symbols[key] ?? key).join('')
}

function position(menu: HTMLElement, x: number, y: number, anchor?: DOMRect, above = false) {
  const { offsetWidth: width, offsetHeight: height } = menu
  if (above) y -= height
  if (anchor) {
    // Beside the menu, not over its edge. One with tiles has more room around its lines.
    const edge = menu.dataset.notes ? 7 : 5, gap = menu.dataset.notes ? edge + 5 : edge
    x = anchor.right + gap
    if (x + width > innerWidth - 6) x = anchor.left - width - gap
    y = anchor.top - edge
  }
  menu.style.left = Math.max(6, Math.min(x, innerWidth - width - 6)) + 'px'
  menu.style.top = Math.max(6, Math.min(y, innerHeight - height - 6)) + 'px'
}

/** What a menu says about itself in its first line. */
const heading = ([first, next]: MenuItem[]) => !!first && !('type' in first) && first.enabled === false && !!next && 'type' in next

const noted = (items: MenuItem[]) => items.some(item => 'note' in item && item.note) || undefined
/** The picture of a line that also says what it does. */
function MenuTile({ plugin, own, children }: { plugin?: string; own: boolean; children: ReactNode }) {
  const info = usePlugins(s => s.list.find(p => p.key === plugin))
  return <b className="menu-tile" style={plugin ? tintOf(info) : undefined}>{own && info ? <PluginIcon plugin={info} /> : children}</b>
}

function CanvasMenu({ items, x, y, mac, desktop, label = '画布操作', popup, above, close }: Options & { close: (id: string | null) => void }) {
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
    position(main.current!, x, y, undefined, above)
    main.current!.focus({ preventScroll: true })
    const dismiss = () => close(null)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      cancelHover()
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [x, y, above, close])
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
    const marked = !popup || list.some(item => 'id' in item && iconOf(item.id))
    return list.map((item, i) => {
      if ('type' in item) return popup && i === 1 && heading(list) ? null : <hr key={i} />
      if (popup && !i && heading(list)) return <p key={item.id} title={item.label}>{item.label}</p>
      const label = popup ? item.label.replace(chosen, '') : tr(item.label), check = popup && chosen.test(item.label)
      const Mark = item.id === 'open' && !desktop ? ArrowDownToLine : iconOf(item.id) ?? (popup ? undefined : FileText)
      const active = branch?.command === item
      return <button type="button" role="menuitem" tabIndex={-1} disabled={item.enabled === false}
        key={item.id} data-command={item.id} title={item.id === 'dissolve' ? tr('解散分组，内容移至上级目录') : item.id === 'paste' || popup ? label : undefined}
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
        {item.note ? <MenuTile plugin={item.plugin} own={!!item.submenu}>{Mark && <Mark aria-hidden="true" />}</MenuTile> : Mark ? <Mark aria-hidden="true" /> : marked && <i aria-hidden="true" />}<span>{label}{item.note && <small>{item.note}</small>}</span>
        {item.submenu ? <ChevronRight /> : check ? <Check className="menu-check" aria-label={tr('当前')} /> : item.accelerator && <kbd>{tr(shortcut(item.accelerator, mac))}</kbd>}
      </button>
    })
  }
  return <div className="canvas-menu-layer" onContextMenu={event => event.preventDefault()}
    onPointerDown={event => { if (event.target === event.currentTarget) close(null) }}>
    <div ref={main} className="canvas-menu" data-popup={popup} data-notes={noted(items)} role="menu" tabIndex={-1} aria-label={tr(label)}
      onScroll={() => open(null)}>{rows(items)}</div>
    {branch?.command.submenu && <div className="canvas-menu" data-popup={popup} data-notes={noted(branch.command.submenu)} role="menu" ref={sub} aria-label={tr(branch.command.label)}
      onPointerEnter={cancelHover}>{rows(branch.command.submenu, true)}</div>}
  </div>
}

let dismissPrevious: (() => void) | undefined
export const closeCanvasMenu = () => dismissPrevious?.()

/** The one menu of the app, on a computer and in a browser. On a phone it is a sheet. */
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

/** The menus of buttons and rows. */
export const showPopup = (items: MenuItem[], x: number, y: number, options: { title?: string; label?: string; above?: boolean } = {}) =>
  showCanvasMenu({ label: '操作', ...options, items, x, y, mac: host.platform === 'darwin', desktop: native, popup: true })
