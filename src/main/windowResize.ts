import { screen, type BrowserWindow, type Point, type Rectangle } from 'electron'
import { draggedBounds, windowEdges, type WindowEdge } from '@core/windowResize'

export function attachWindowResize(win: BrowserWindow) {
  if (process.platform !== 'darwin') return
  const page = win.webContents
  let drag:
    | {
        edge: WindowEdge
        initial: Rectangle
        start: Point
        minimum: [number, number]
        topLimit: number
      }
    | undefined
  const cancel = () => {
    drag = undefined
  }
  const enabled = () => win.isResizable() && !win.isFullScreen() && !win.isSimpleFullScreen()
  const sync = () => {
    cancel()
    if (!page.isDestroyed()) page.send('window:resize-enabled', enabled())
  }
  win.on('blur', cancel)
  win.on('enter-full-screen', sync)
  win.on('leave-full-screen', sync)
  page.on('did-finish-load', sync)
  page.on('render-process-gone', cancel)
  // Only the main window's isolated preload sends trusted pointer events.
  // No arbitrary setBounds API is exposed to the page or the browser tab.
  page.ipc.on('window:resize', (event, action: WindowEdge | 'move' | 'end', x: number, y: number) => {
    if (event.senderFrame !== page.mainFrame || win.isDestroyed()) return
    if (action === 'end' || !enabled()) return cancel()
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (action !== 'move') {
      if (!windowEdges.includes(action)) return
      const initial = win.getBounds()
      const [minWidth, minHeight] = win.getMinimumSize()
      const { workArea } = screen.getDisplayMatching(initial)
      drag = {
        edge: action,
        initial,
        start: { x, y },
        minimum: [minWidth, minHeight],
        topLimit: Math.min(initial.y, workArea.y),
      }
    } else if (drag) {
      const { edge, initial, start, minimum, topLimit } = drag
      const next = draggedBounds(edge, initial, start, { x, y }, minimum, topLimit)
      const current = win.getBounds()
      if (current.width !== next.width || current.height !== next.height) win.setBounds(next, false)
    }
  })
}
