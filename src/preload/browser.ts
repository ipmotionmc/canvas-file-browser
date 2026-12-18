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
