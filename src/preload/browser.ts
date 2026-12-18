import { inspectWebPage } from '../main/web/page'
import { installIpviseExport } from './ipvise'
import { ipcRenderer } from 'electron'
import { targetPage, type CaptureKind } from '@core/douyin'
import { inspectDouyin } from '../main/douyin/page'

// The untrusted page receives no bridge. Only the host can request a fixed operation.
if (process.isMainFrame) {
  installIpviseExport()
  ipcRenderer.on(
    'capture:read',
    (_event, id: string, expected: string, kind: CaptureKind, scroll: boolean, first: boolean) => {
      if (!['comments', 'download', 'works'].includes(kind) || targetPage(location.href)?.url !== expected)
        return
      try {
        ipcRenderer.send('capture:result', id, inspectDouyin(kind, scroll, first))
      } catch {
        ipcRenderer.send('capture:result', id, null)
      }
    }
  )
}


if (process.isMainFrame) {
  ipcRenderer.on('web:observe', async (_event, token: string, expected: string, direction: number) => {
    if (location.href !== expected || !/^https?:$/.test(location.protocol)) return
    try {
      if (direction === 1 || direction === -1)
        window.scrollBy({ top: direction * innerHeight * 0.8, behavior: 'instant' })
      // Wait briefly for lazy content and the first client-side render.
      await new Promise(resolve => setTimeout(resolve, direction ? 420 : 220))
      if (location.href === expected) ipcRenderer.send('web:observation', token, inspectWebPage())
    } catch { ipcRenderer.send('web:observation', token, null) }
  })
}
