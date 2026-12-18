import { ipcRenderer } from 'electron'

// Transfer the private view ↔ logic port once. No shell IPC is exposed.
ipcRenderer.once('plugin:port', event => {
  window.postMessage('bohu:port', '*', event.ports)
})
