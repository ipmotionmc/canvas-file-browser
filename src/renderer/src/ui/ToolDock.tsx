import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { Icon } from './Icon'
import { GalleryButton } from './GalleryButton'
import { DockFileActions } from './DockActions'
import { DOCK_SPOTS as SPOTS, nearestSpot, parseSpot, type DockSpot } from './dockSpot'

const STORAGE_KEY = 'toolDockSpot'
const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'

function readSpot(): DockSpot {
  try { return parseSpot(localStorage.getItem(STORAGE_KEY)) } catch { return 'bottom' }
}

/**
 * Slot ③ of the system: one tool dock. It sits bottom-centre by default and can be dragged by its grip to
 * any edge, where it snaps (vertical on the sides). The spot is remembered; double-clicking the grip resets it.
 */
export function ToolDock({ onPick }: { onPick: () => void }) {
  const stats = useUi(s => s.stats)
  const crumbs = useUi(s => s.crumbs)
  const root = useUi(s => s.root)
  const current = crumbs.at(-1)
  const [spot, setSpot] = useState<DockSpot>(readSpot)
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number; target: DockSpot } | null>(null)
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    document.documentElement.dataset.dock = spot
    return () => { delete document.documentElement.dataset.dock }
  }, [spot])

  const place = (next: DockSpot) => {
    setSpot(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch { /* 无存储 */ }
  }
  const surface = () => (ref.current?.offsetParent ?? document.body).getBoundingClientRect()
  const start = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !ref.current) return
    e.preventDefault()
    const r = ref.current.getBoundingClientRect()
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* 指针已失效 */ }
    setDrag({ x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, target: spot })
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return
    setDrag({ ...drag, x: e.clientX, y: e.clientY, target: nearestSpot(e.clientX, e.clientY, surface()) })
  }
  const end = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return
    const moved = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 0 || drag.target !== spot
    setDrag(null)
    if (e.type === 'pointerup' && moved) place(drag.target)
  }
  const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = ({ ArrowUp: 'top', ArrowDown: 'bottom', ArrowLeft: 'left', ArrowRight: 'right' } as Record<string, DockSpot>)[e.key]
    if (next) { e.preventDefault(); place(next) }
  }
  const style = drag ? { position: 'fixed' as const, left: drag.x - drag.dx, top: drag.y - drag.dy, right: 'auto', bottom: 'auto', transform: 'none' } : undefined

  return <>
    {drag && SPOTS.map(s => <div key={s} className={`dock-snap snap-${s}` + (drag.target === s ? ' active' : '')} aria-hidden="true" />)}
    <nav ref={ref} className={`canvas-dock tool-surface hud dock-${spot}` + (drag ? ' lifted' : '')} style={style} aria-label="画布工具">
      <button type="button" className="dock-grip" aria-label="移动工具栏（方向键吸附到四边，双击复位）" title="拖动到任意边缘；双击回到底部"
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onDoubleClick={() => place('bottom')} onKeyDown={keys}>
        <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true"><circle cx="2" cy="2" r="1.2" /><circle cx="6" cy="2" r="1.2" /><circle cx="2" cy="7" r="1.2" /><circle cx="6" cy="7" r="1.2" /><circle cx="2" cy="12" r="1.2" /><circle cx="6" cy="12" r="1.2" /></svg>
      </button>
      <button className="icon-btn" onClick={() => engine?.overview()} aria-label="回到全局" title={`回到全局（${MOD}0）`}><Icon name="map" size={17} /></button>
      <button className="icon-btn" onClick={() => engine?.up()} disabled={crumbs.length < 2} aria-label="返回上一层" title="返回上一层"><Icon name="up" size={17} /></button>
      <span className="toolbar-divider" />
      <button className="icon-btn" onClick={() => engine?.zoomBy(1 / 1.5)} aria-label="缩小" title={`缩小（${MOD}−）`}><Icon name="minus" size={18} /></button>
      <output className="zoom-value" title="相对于全局视图的缩放倍数">{stats?.zoom ?? '1.00×'}</output>
      <button className="icon-btn" onClick={() => engine?.zoomBy(1.5)} aria-label="放大" title={`放大（${MOD}+）`}><Icon name="plus" size={18} /></button>
      <button className="icon-btn" onClick={() => engine?.fitCurrent()} aria-label="适合当前文件夹" title="适合当前文件夹"><Icon name="fit" size={17} /></button>
      <span className="toolbar-divider" />
      <DockFileActions onPick={onPick} />
      <GalleryButton path={current?.path ?? root?.path} />
    </nav>
  </>
}
