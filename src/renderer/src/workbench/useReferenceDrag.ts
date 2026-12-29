import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { hoverConversation } from './agentReference'
import type { Entry } from '@core/types'
import type { CanvasEngine } from '../canvas/engine'

/** Claim the pointer before the canvas starts a layout transaction or file move.
 * Leaving the composer, losing focus or cancelling never changes the source. */
export function useReferenceDrag(
  canvas: CanvasEngine | null,
  panel: RefObject<HTMLElement | null>,
  drop: (file: Entry) => void,
  tap: (file: Entry, point: { x: number; y: number }) => void
) {
  const latest = useRef({ drop, tap })
  useLayoutEffect(() => { latest.current = { drop, tap } })
  useEffect(() => {
    const target = panel.current
    if (!canvas || !target) return
    let cancel: (() => void) | undefined
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !cancel) return
      e.preventDefault()
      e.stopImmediatePropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    canvas.beginReferenceDrag = (file, down) => {
      if (down.pointerType === 'touch' || !['image', 'video', 'audio'].includes(file.fileType ?? '')) return false
      down.preventDefault()
      cancel?.()
      const surface = down.currentTarget as HTMLElement
      surface.setPointerCapture(down.pointerId)
      const controller = new AbortController()
      const events = { capture: true, signal: controller.signal }
      const chip = document.createElement('div')
      chip.className = 'seed-drag-chip'
      const inside = (e: PointerEvent) => {
        const r = target.getBoundingClientRect()
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      }
      const finish = () => {
        controller.abort()
        chip.remove()
        hoverConversation(null)
        delete target.dataset.referenceDrag
        cancel = undefined
      }
      cancel = finish
      window.addEventListener('pointermove', (e) => {
        if (e.pointerId !== down.pointerId) return
        e.stopPropagation()
        if (!chip.isConnected) {
          if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return
          document.body.append(chip)
        }
        const over = inside(e)
        chip.hidden = hoverConversation(over ? null : file, e)
        const state = over ? 'over' : 'moving'
        if (target.dataset.referenceDrag !== state) {
          target.dataset.referenceDrag = state
          chip.textContent = (over ? '松开插入 @ 引用 · ' : '拖入提示词 · ') + file.name
        }
        chip.style.transform = 'translate3d(' + (e.clientX + 12) + 'px,' + (e.clientY + 14) + 'px,0)'
      }, events)
      window.addEventListener('pointerup', (e) => {
        if (e.pointerId !== down.pointerId) return
        e.stopPropagation()
        const dragged = chip.isConnected
        const insert = dragged && inside(e)
        if (dragged && !insert) hoverConversation(file, e)
        finish()
        if (insert) latest.current.drop(file)
        else if (!dragged) { canvas.selectEntry(file); latest.current.tap(file, { x: e.clientX, y: e.clientY }) }
      }, events)
      window.addEventListener('pointercancel', finish, events)
      window.addEventListener('blur', finish, { signal: controller.signal })
      return true
    }
    return () => {
      cancel?.()
      window.removeEventListener('keydown', escape, true)
      canvas.beginReferenceDrag = undefined
    }
  }, [canvas, panel])
}
