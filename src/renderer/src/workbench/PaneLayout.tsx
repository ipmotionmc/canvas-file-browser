import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { WorkspaceView } from '@core/agent'
import { useAgent } from '../agent/store'
import { useT } from '../preferences/i18n'
import { changePreferences, usePreferences } from '../preferences/store'
import { chatLayout, clampPane, defaultChat, sessionLayout, type PaneSize } from './sessionLayout'

type Pane = 'rail' | 'chat'
type Drag = { pane: Pane; id: number; start: number; initial: number; width: number }

// Keep transient resize state here. The conversation and canvas are stable
// children and don't need a full workbench render on every pointer move.
export function PaneLayout({ children, className, view, side, skills, canReference }: {
  children: ReactNode; className: string; view: WorkspaceView; side: boolean; skills: boolean; canReference: boolean
}) {
  const tr = useT()
  const english = usePreferences(s => s.locale === 'en')
  const preferredChat = useAgent(s => s.sidebarWidth)
  const [viewport, resize] = useState(window.innerWidth)
  const [drag, setDrag] = useState<Drag | null>(null)
  const drawer = viewport <= 850
  const saved = usePreferences(s => drawer ? s.settings.sessionDrawerWidth : s.settings.sessionListWidth)
  const showChat = view === 'split' && !skills && viewport > 690
  useEffect(() => {
    const update = () => resize(window.innerWidth)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  useEffect(() => {
    const cancel = () => setDrag(null)
    cancel()
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [viewport, view, side, skills])

  const rail = sessionLayout(viewport, showChat, english, drag?.pane === 'rail' ? drag.width : saved)
  const left = side && !drawer ? rail.width : 0
  const chat = chatLayout(viewport, left, drag?.pane === 'chat' ? drag.width : preferredChat)

  function divider(pane: Pane, bounds: PaneSize, offset: number) {
    const { min, max, width } = bounds
    const active = drag?.pane === pane ? drag : null
    const save = (value: number | null) => {
      if (pane === 'rail') changePreferences(drawer ? { sessionDrawerWidth: value } : { sessionListWidth: value })
      else useAgent.getState().setWidth(value ?? defaultChat)
    }
    const label = tr(pane === 'rail' ? '调整会话列表宽度' : '调整 Agent 侧栏宽度')
    const position = (d: Drag, x: number) => clampPane(bounds, d.initial + x - d.start)
    return <div key={pane} className="pane-divider" data-pane={pane} data-active={!!active}
      style={{ left: offset + width }} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={label} title={tr(pane === 'rail' ? '拖动调整会话列表宽度，双击恢复默认' : '拖动调整对话宽度，双击恢复默认')}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
      onPointerDown={e => {
        if (drag || e.button !== 0 || !e.isPrimary) return
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        setDrag({ pane, id: e.pointerId, start: e.clientX, initial: width, width })
      }}
      onPointerMove={e => {
        if (active?.id !== e.pointerId) return
        const next = position(active, e.clientX)
        if (next !== active.width) setDrag({ ...active, width: next })
      }}
      onPointerUp={e => {
        if (active?.id !== e.pointerId) return
        const next = position(active, e.clientX)
        if (next !== active.initial) save(next)
        setDrag(null)
      }}
      onLostPointerCapture={e => { if (active?.id === e.pointerId) setDrag(null) }}
      onPointerCancel={e => { if (active?.id === e.pointerId) setDrag(null) }}
      onDoubleClick={() => save(null)}
      onKeyDown={e => {
        if (e.key === 'Escape') setDrag(null)
        else if (active) return
        else if (e.key === 'Enter') save(null)
        else if (e.key === 'Home' || e.key === 'End') save(e.key === 'Home' ? min : max)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const next = clampPane(bounds, width + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 32 : 8))
          if (next !== width) save(next)
        } else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />
  }
  return <main data-can-reference={canReference} className={className} data-resizing={drag?.pane}
    style={{ '--rail': rail.width + 'px', '--conversation': chat.width + 'px' } as CSSProperties}>
    {children}
    {side && divider('rail', rail, 0)}
    {showChat && !(drawer && side) && divider('chat', chat, left)}
  </main>
}
