import type { OriginalCollector } from './originals'
import { dialog, type BrowserWindow, type IpcMainEvent, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { ipviseProject, type IpScope } from '@core/ipviseRoute'
import { bounded } from '../browserTimeout'
import { exportIpvise } from './export'

export async function exportPage(win: BrowserWindow, page: WebContents, project: string, scope: IpScope, signal: AbortSignal, originals?: OriginalCollector) {
  const check = () => {
    if (signal.aborted || win.isDestroyed() || page.isDestroyed() || ipviseProject(page.getURL()) !== project)
      throw Error('页面已切换或导出已取消')
  }
  check()
  const read = async (node?: string) => {
    check()
    const id = randomUUID()
    const ipc = page.ipc
    let receive!: (event: IpcMainEvent, key: string, value: unknown) => void
    const abort = () => {
      if (!page.isDestroyed() && ipviseProject(page.getURL()) === project) page.send('ipvise:cancel', id)
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const pending = new Promise<unknown>(resolve => {
        receive = (event, key, value) => {
          if (id === key && event.senderFrame === page.mainFrame) resolve(value)
        }
        ipc.on('ipvise:result', receive)
        page.send('ipvise:read', id, project, scope, node)
      })
      const value = await bounded(pending, signal, 15000)
      check()
      return value
    } finally {
      signal.removeEventListener('abort', abort)
      ipc.off('ipvise:result', receive)
    }
  }
  return exportIpvise(project, scope, async (nodes, edges) => {
    const result = await dialog.showOpenDialog(win, {
      title: '选择导出位置', buttonLabel: '在此新建画布项目',
      message: `将导出 ${nodes} 个节点和 ${edges} 条连线。预览不可用时保留节点说明。`,
      properties: ['openDirectory', 'createDirectory'],
    })
    return result.canceled ? undefined : result.filePaths[0]
  }, {read, check,
    collect: originals && ((folder, nodes) => originals.collect(page, win.webContents, project, signal, folder, nodes)),
    progress(done, total) {
    win.webContents.send('ipvise:progress', { done, total })
  }})
}
