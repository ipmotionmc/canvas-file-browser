import { usePreferences } from './preferences/store'
import { native } from './sources/runtime'
import './windowFrame.css'

/** Three buttons of 46 pixels, as Windows draws them. */
const usual = 138
interface Overlay extends EventTarget { visible: boolean; getTitlebarAreaRect(): DOMRect }

/** Windows puts its buttons over the end of our top row. This keeps room for them, and gives them the color of the text. */
export function installWindowFrame() {
  const frame = native ? window.desktop.frame : undefined
  if (!frame) return
  const root = document.documentElement, overlay = frame.pretend ? undefined : (navigator as { windowControlsOverlay?: Overlay }).windowControlsOverlay
  root.dataset.frame = 'windows'
  // They are gone while the window is in full screen, and zooming the page changes how many of its pixels they take.
  const measure = () => {
    const area = overlay?.visible ? overlay.getTitlebarAreaRect() : undefined
    root.style.setProperty('--window-controls', (overlay && !overlay.visible ? 0 : area?.width ? Math.max(0, Math.ceil(innerWidth - area.right)) : usual) + 'px')
  }
  measure()
  overlay?.addEventListener('geometrychange', measure)
  window.addEventListener('resize', measure)
  // Something that covers the window in colors of its own says so with an event.
  let over: string | undefined
  const symbols = () => { const color = over ?? usePreferences.getState().palette.ui.ink; root.style.setProperty('--window-symbols', color); frame.symbols(color) }
  symbols()
  usePreferences.subscribe(symbols)
  window.addEventListener('bohu:frame', (event) => { over = (event as CustomEvent<string | undefined>).detail; symbols() })
  if (frame.pretend) document.body.append(pretend(frame.press))
}

/** Stands in for the buttons of Windows on another system. */
function pretend(press: (button: 'minimize' | 'maximize' | 'close') => void) {
  const row = document.createElement('div')
  row.className = 'window-controls'
  for (const [button, path] of [['minimize', 'M0 5.5h10'], ['maximize', 'M.5.5h9v9h-9z'], ['close', 'M0 0l10 10M10 0L0 10']] as const) {
    const b = document.createElement('button')
    b.type = 'button'; b.tabIndex = -1; b.dataset.button = button
    b.innerHTML = `<svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor"><path d="${path}"/></svg>`
    b.onclick = () => press(button)
    row.append(b)
  }
  return row
}
