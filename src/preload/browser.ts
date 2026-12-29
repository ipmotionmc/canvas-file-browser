import { pageOperations } from '../main/web/page'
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
  ipcRenderer.on('web:call', async (_event, token: string, name: string, args: unknown[]) => {
    try {
      if (!Object.hasOwn(pageOperations, name)) throw Error('不支持的网页操作')
      const operation = pageOperations[name as keyof typeof pageOperations] as (...args: unknown[]) => unknown
      ipcRenderer.send('web:return', token, { value: await operation(...args) })
    } catch (error) {
      ipcRenderer.send('web:return', token, { error: error instanceof Error ? error.message : '网页操作失败' })
    }
  })
}
