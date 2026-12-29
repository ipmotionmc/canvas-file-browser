import { useEffect, type RefObject } from 'react'

/** A sheet follows the finger that pulls its handle, and closes when it was pulled far or quickly enough. */
export function useSheetDrag(sheet: RefObject<HTMLElement | null>, close: () => void, active = true) {
  useEffect(() => {
    const el = sheet.current
    if (!el || !active) return
    let start: { id: number; y: number; at: number } | undefined
    const down = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.sheet-handle') || target.closest('button,input')) return
      // A sheet can stand on another one. Only the one on top is pulled.
      e.stopPropagation()
      start = { id: e.pointerId, y: e.clientY, at: e.timeStamp }
      target.setPointerCapture(e.pointerId)
      el.style.transition = 'none'
    }
    const move = (e: PointerEvent) => { if (start?.id === e.pointerId) el.style.translate = '0 ' + Math.max(0, e.clientY - start.y) + 'px' }
    const up = (e: PointerEvent) => {
      if (start?.id !== e.pointerId) return
      const pulled = e.clientY - start.y, speed = pulled / Math.max(1, e.timeStamp - start.at)
      start = undefined
      el.style.transition = 'translate .2s ease-out'
      if (e.type === 'pointerup' && (pulled > 90 || pulled > 24 && speed > .5)) { el.style.translate = '0 100%'; setTimeout(close, 160) }
      else el.style.translate = ''
    }
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up)
    }
  }, [sheet, close, active])
}
