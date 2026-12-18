import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleDashed, LoaderCircle } from 'lucide-react'
import type { GenerationGroup } from '../canvas/generationGroup'
import { engine } from '../App'
import './generationStrip.css'

const marks = { ready: Check, active: LoaderCircle, issue: CircleAlert, draft: CircleDashed }

export const GenerationStrip = memo(function GenerationStrip({ group, selected }: {
  group: GenerationGroup
  selected?: string
}) {
  const [compact, collapse] = useState(false)
  const [hover, inspect] = useState<number>()
  const strip = useRef<HTMLDivElement>(null)
  const [capacity, resize] = useState(8)
  const [page, turn] = useState(0)
  const { items, active, ready, issues } = group
  const current = items.find(item => item.path === selected)
  const target = current ?? items.find(item => item.tone === 'active') ?? items.find(item => item.tone === 'issue')
  const targetPage = target ? Math.floor(items.indexOf(target) / capacity) : 0
  const lastPage = Math.ceil(items.length / capacity) - 1
  const start = Math.min(page, lastPage) * capacity
  const visible = items.slice(start, start + capacity)
  const detail = visible.find(item => item.id === hover)
  const title = group.name + '，共 ' + items.length + ' 项，' + ready + ' 项就绪，' + active + ' 项进行中，' + issues + ' 项需处理'
  useLayoutEffect(() => {
    const surface = strip.current?.closest('.canvas-surface')
    if (!surface) return
    const observer = new ResizeObserver(([entry]) => {
      // Leave room for the summary, paging arrows and the canvas settings.
      const width = entry.contentRect.width
      const space = width - (width > 550 ? 365 : 255)
      resize(Math.max(1, Math.min(10, Math.floor(space / (items.length > 99 ? 54 : 44)))))
    })
    observer.observe(surface)
    return () => observer.disconnect()
  }, [items.length])
  useLayoutEffect(() => { turn(targetPage) }, [targetPage, target?.id])
  useEffect(() => {
    if (!detail || compact || !engine) return
    const canvas = engine
    canvas.highlightGeneration(group.id, detail.id)
    return () => canvas.highlightGeneration(group.id)
  }, [group.id, detail, compact])

  return (
    <div className="generation-strip hud" ref={strip} role="group" aria-label="画布生成进度">
      <button className="gs-summary" title={title} aria-expanded={!compact}
        aria-label={compact ? '展开生成进度' : '收起生成进度'}
        onClick={() => { collapse(!compact); inspect(undefined) }}>
        {compact ? <ChevronRight /> : <ChevronLeft />}
        {!compact && <strong>{group.name}</strong>}
        <span aria-live="polite">{ready}/{items.length} 就绪</span>
      </button>
      {!compact && (
        <div className="gs-rail">
          {lastPage > 0 && <button aria-label="上一组素材" disabled={!start}
            onClick={() => turn(start / capacity - 1)}><ChevronLeft /></button>}
          {visible.map((item, index) => {
            const Mark = marks[item.tone]
            const number = String(start + index + 1).padStart(2, '0')
            return <button key={item.id} data-tone={item.tone}
              aria-current={current === item ? 'true' : undefined}
              aria-label={'定位第 ' + number + ' 项，' + item.name + '，' + item.status}
              onPointerEnter={() => inspect(item.id)} onPointerLeave={() => inspect(undefined)}
              onFocus={() => inspect(item.id)} onBlur={() => inspect(undefined)}
              onClick={() => { inspect(undefined); engine?.focusGeneration(group.id, item.id) }}>
              <Mark aria-hidden="true" />{number}
            </button>
          })}
          {lastPage > 0 && <button aria-label="下一组素材" disabled={start + capacity >= items.length}
            onClick={() => turn(start / capacity + 1)}><ChevronRight /></button>}
        </div>
      )}
      {detail && <div className="gs-detail" role="tooltip">
        <strong>{detail.name}</strong><span>{detail.detail}</span>
      </div>}
    </div>
  )
})
