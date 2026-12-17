import { ipcRenderer } from 'electron'
import { windowEdges } from '@core/windowResize'

// This layer belongs to the desktop shell. It survives workbench rerenders
// and never installs listeners in web previews or the SaaS workspace.
export function installWindowResize() {
  const layer = document.createElement('div')
  layer.className = 'window-edges'
  layer.setAttribute('aria-hidden', 'true')
  let drag: { pointer: number; grip: HTMLElement } | undefined
  let frame = 0
  function end() {
    if (!drag) return
    const { pointer, grip } = drag
    drag = undefined
    cancelAnimationFrame(frame)
    frame = 0
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer)
    delete layer.dataset.dragging
    layer.style.cursor = ''
    ipcRenderer.send('window:resize', 'end')
  }
  function move(e: PointerEvent) {
    ipcRenderer.send('window:resize', 'move', e.screenX, e.screenY)
  }
  for (const edge of windowEdges) {
    const grip = document.createElement('div')
    grip.dataset.edge = edge
    grip.style.cursor = edge + '-resize'
    grip.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || e.button !== 0 || !e.isPrimary || drag) return
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      drag = { pointer: e.pointerId, grip }
      layer.dataset.dragging = edge
      layer.style.cursor = grip.style.cursor
      ipcRenderer.send('window:resize', edge, e.screenX, e.screenY)
    })
    grip.addEventListener('pointermove', (e) => {
      if (!e.isTrusted || drag?.pointer !== e.pointerId) return
      if (!(e.buttons & 1)) return end()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => move(e))
    })
    grip.addEventListener('pointerup', (e) => {
      if (!e.isTrusted || drag?.pointer !== e.pointerId) return
      move(e)
      end()
    })
    const cancel = (e: PointerEvent) => {
      if (drag?.grip === grip && drag.pointer === e.pointerId) end()
    }
    grip.addEventListener('lostpointercapture', cancel)
    grip.addEventListener('pointercancel', cancel)
    layer.append(grip)
  }
  window.addEventListener('blur', end)
  ipcRenderer.on('window:resize-enabled', (_event, enabled: boolean) => {
    end()
    layer.hidden = !enabled
  })
  document.body.append(layer)
}
