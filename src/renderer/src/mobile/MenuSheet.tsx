import { useCallback, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import type { MenuItem } from '@core/types'
import { useT } from '../preferences/i18n'
import { useBack } from './nav'
import { useSheetDrag } from './sheet'

type Command = Exclude<MenuItem, { type: 'separator' }>
const mark = /\s*✓$/

/** Every menu on a phone: at the bottom, where the thumb is. A submenu takes the place of the list instead of opening beside it. */
export function MenuSheet({ about = '', items, icons, close }: { about?: string; items: MenuItem[]; icons: Record<string, LucideIcon>; close: (id: string | null) => void }) {
  const tr = useT(), sheet = useRef<HTMLDivElement>(null)
  const [inside, enter] = useState<Command>()
  const [leaving, setLeaving] = useState(false)
  // The finger that was held to open this is still down. Lifting it chooses nothing, wherever it is.
  const pressed = useRef(false)
  const leave = useCallback((id: string | null) => { setLeaving(true); close(id) }, [close])
  const dismiss = useCallback(() => leave(null), [leave])
  useSheetDrag(sheet, dismiss)
  useBack(!leaving, () => inside ? enter(undefined) : dismiss())
  // What a menu says about itself in its first line is the title of the sheet.
  const { title, groups } = useMemo(() => {
    const list = [...inside?.submenu ?? items], first = list[0]
    const title = inside ? inside.label : first && !('type' in first) && first.enabled === false && list[1] && 'type' in list[1] ? (list.splice(0, 2), first.label) : about
    const groups: Command[][] = [[]]
    for (const item of list) if ('type' in item) groups.push([]); else groups.at(-1)!.push(item)
    return { title, groups: groups.filter(g => g.length) }
  }, [items, inside, about])
  return <div className="canvas-menu-layer sheet-layer" data-leaving={leaving} onContextMenu={e => e.preventDefault()} onPointerDownCapture={() => { pressed.current = true }}
    onClickCapture={e => { if (!pressed.current && e.detail) { e.preventDefault(); e.stopPropagation() } }} onPointerDown={e => { if (e.target === e.currentTarget) dismiss() }}>
    <div ref={sheet} className="canvas-menu menu-sheet" role="menu" aria-label={tr(title || '操作')}>
      <header className="sheet-handle">
        {inside && <button type="button" className="sheet-back" aria-label={tr('返回')} onClick={() => enter(undefined)}><ChevronLeft /></button>}
        {title && <strong>{tr(title)}</strong>}
      </header>
      <div className="sheet-body" key={inside?.id}>{groups.map((group, i) => <div className="sheet-group" key={i}>{group.map(item => {
        const label = tr(item.label), Mark = icons[item.id]
        return <button type="button" role="menuitem" key={item.id} data-command={item.id} disabled={item.enabled === false}
          aria-haspopup={item.submenu ? 'menu' : undefined} onClick={() => item.submenu ? enter(item) : leave(item.id)}>
          {Mark && <Mark aria-hidden />}<span>{label.replace(mark, '')}</span>{item.submenu ? <ChevronRight /> : mark.test(label) && <Check className="sheet-check" />}
        </button>
      })}</div>)}</div>
    </div>
  </div>
}
