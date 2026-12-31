import { app, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

/**
 * On Windows our own top row takes the place of the title bar, and the system only puts its three buttons over the end of
 * it. `pretend` shows the same on another computer, for working on it: `BOHU_FRAME=windows npm run dev`.
 */
export const frame: 'windows' | 'pretend' | undefined = process.platform === 'win32' ? 'windows' : !app.isPackaged && process.env.BOHU_FRAME === 'windows' ? 'pretend' : undefined
// One pixel less than the row, so its line goes on below the buttons.
const height = 45
export const frameOptions = (): BrowserWindowConstructorOptions =>
  frame === 'windows' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#697384', height } }
    : { titleBarStyle: frame ? 'hidden' : process.platform === 'darwin' ? 'hiddenInset' : 'default' }
export const frameArguments = () => frame ? ['--bohu-frame=' + frame] : []

export function attachWindowFrame(win: BrowserWindow) {
  if (!frame) return
  const page = win.webContents
  if (frame === 'windows') page.ipc.on('window:symbols', (event, color: string) => {
    if (event.senderFrame === page.mainFrame && !win.isDestroyed() && /^#[0-9a-f]{6}$/i.test(color)) win.setTitleBarOverlay({ color: '#00000000', symbolColor: color, height })
  })
  else {
    if (process.platform === 'darwin') win.setWindowButtonVisibility(false)
    page.ipc.on('window:press', (event, button: string) => {
      if (event.senderFrame !== page.mainFrame || win.isDestroyed()) return
      if (button === 'close') win.close()
      else if (button === 'minimize') win.minimize()
      else if (win.isMaximized()) win.unmaximize(); else win.maximize()
    })
  }
}
