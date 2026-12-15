import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { WorkspaceView } from '@core/agent'
import { useT } from '../preferences/i18n'
import { changePreferences, usePreferences } from '../preferences/store'
import { sessionLayout } from './sessionLayout'

export function SessionRail({ children, view }: { children: ReactNode; view: WorkspaceView }) {
  const tr = useT()
  const english = usePreferences(s => s.locale === 'en')
  const saved = usePreferences(s => s.settings.sessionListWidth)
  const [viewport, resize] = useState(window.innerWidth)
  const [preview, setPreview] = useState<number | null>(null)
  const drag = useRef<{ id: number; offset: number } | null>(null)
  useEffect(() => {
    const update = () => resize(window.innerWidth)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  const compact = viewport <= 850
  const { width, min, max } = sessionLayout(viewport, view === 'split', english, preview ?? saved)
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)))
  const save = (value: number | null) => changePreferences({ sessionListWidth: value })
  const cancel = () => { drag.current = null; setPreview(null) }
  return <aside className="wb-sidebar" aria-label={tr('Agent 会话列表')} style={{ width: compact ? undefined : width }}>
    {children}
    {!compact && <div className="session-divider" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={tr('调整会话列表宽度')} title={tr('拖动调整会话列表宽度，双击恢复默认')}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, offset: e.clientX - width }
      }}
      onPointerMove={e => {
        const active = drag.current
        if (active?.id === e.pointerId) setPreview(clamp(e.clientX - active.offset))
      }}
      onPointerUp={e => {
        const active = drag.current
        if (active?.id !== e.pointerId) return
        const next = clamp(e.clientX - active.offset)
        if (next !== sessionLayout(viewport, view === 'split', english, saved).width) save(next)
        cancel()
      }}
      onLostPointerCapture={cancel} onPointerCancel={cancel} onDoubleClick={() => save(null)}
      onKeyDown={e => {
        if (e.key === 'Escape') cancel()
        else if (e.key === 'Enter') save(null)
        else if (e.key === 'Home' || e.key === 'End') save(e.key === 'Home' ? min : max)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
          save(clamp(width + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 32 : 8)))
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    />}
  </aside>
}
