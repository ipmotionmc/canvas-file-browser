import { contextBridge, ipcRenderer } from 'electron'
import { createDesktopApi } from './api'
import { installWindowResize } from './windowResize'

if (process.platform === 'darwin' && process.isMainFrame) {
  window.addEventListener('DOMContentLoaded', installWindowResize, { once: true })
}
contextBridge.exposeInMainWorld('desktop', createDesktopApi(ipcRenderer, { platform: process.platform, shell: 'electron', assets: 'cfb://' }))
