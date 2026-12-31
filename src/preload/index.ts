import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createDesktopApi, type WindowFrame } from './api'
import { installWindowResize } from './windowResize'

if (process.platform === 'darwin' && process.isMainFrame) {
  window.addEventListener('DOMContentLoaded', installWindowResize, { once: true })
}
const kind = process.argv.find(a => a.startsWith('--bohu-frame='))?.split('=')[1]
const frame: WindowFrame | undefined = kind ? { pretend: kind === 'pretend', symbols: color => ipcRenderer.send('window:symbols', color), press: button => ipcRenderer.send('window:press', button) } : undefined
contextBridge.exposeInMainWorld('desktop', createDesktopApi(ipcRenderer, { platform: frame ? 'win32' : process.platform, frame, shell: 'electron', assets: 'cfb://', filePath: file => webUtils.getPathForFile(file) }))
