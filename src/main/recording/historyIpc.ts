import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { streamFile } from '../streamFile'
import type { TimeSegment } from '@core/operations'
import type { ProjectHistoryService } from './history'
import type { CanvasScene } from '@core/canvasScene'
import { brandedTitle } from '@core/brand'

export function registerHistoryIpc(
  history: ProjectHistoryService | undefined,
  currentRoot: () => string | null
) {
  const viewers = new Map<BrowserWindow, string>()
  const project = (event: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const root = win && viewers.get(win)
    if (!history || !root || event.senderFrame !== event.sender.mainFrame)
      throw Error('此窗口不能访问项目历史')
    return root
  }
  const trusted = (e: IpcMainInvokeEvent) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const url = e.sender.getURL(),
      dev = process.env.ELECTRON_RENDERER_URL
    if (
      !win ||
      viewers.has(win) ||
      e.senderFrame !== e.sender.mainFrame ||
      !(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))
    )
      throw Error('请从工作台打开历史')
    return win
  }
  ipcMain.handle('history:open', async (e) => {
    const parent = trusted(e),
      root = currentRoot()
    if (!history || !root) {
      await dialog.showMessageBox(parent, { message: !root ? '请先打开项目' : '本机创作历史暂不可用' })
      return
    }
    for (const [win, path] of viewers)
      if (path === root && !win.isDestroyed()) {
        win.show()
        win.focus()
        return
      }
    const win = new BrowserWindow({
      parent,
      width: 1230,
      height: 840,
      minWidth: 660,
      minHeight: 520,
      show: false,
      title: brandedTitle(basename(root) + ' · 项目回放'),
      backgroundColor: '#f8fafa',
      webPreferences: {
        partition: 'history-' + randomUUID(),
        preload: join(__dirname, '../preload/history.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    viewers.set(win, root)
    // Never mount project or machine paths in this isolated session.
    const protocol = win.webContents.session.protocol
    protocol.handle('cfb', (request) => {
      const url = new URL(request.url)
      const match = /^\/(auto-[a-f0-9-]{36})\/([a-f0-9]{64})$/.exec(url.pathname)
      if (url.host !== 'history' || !match || !viewers.has(win)) return new Response(null, { status: 403 })
      const asset = history.asset(root, match[1], match[2])
      if (!asset) return new Response(null, { status: 404 })
      return streamFile(request, asset.path, asset.mime, asset.size)
    })
    win.once('closed', () => {
      viewers.delete(win)
      protocol.unhandle('cfb')
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    try {
      const dev = process.env.ELECTRON_RENDERER_URL
      if (dev) await win.loadURL(new URL('/history.html', dev).href)
      else await win.loadFile(join(__dirname, '../renderer/history.html'))
      win.show()
    } catch (error) {
      win.destroy()
      throw error
    }
  })
  ipcMain.handle('history:list', (e) => history!.list(project(e)))
  ipcMain.handle('history:read', (e, id: string) => history!.load(project(e), id))
  ipcMain.handle('history:export', async (e, id: string, count: number, segments: TimeSegment[]) => {
    const root = project(e)
    const selected = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
      title: '选择回放文件夹的存放位置',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (selected.canceled) return false
    await history!.export(root, id, count, segments, join(selected.filePaths[0], '创作回放-' + Date.now()))
    return true
  })
  ipcMain.handle('history:configure', (e, on: boolean) => history!.configure(project(e), on === true))
  ipcMain.handle('history:clear', async (e) => {
    const root = project(e)
    const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender)!, {
      type: 'warning',
      buttons: ['取消', '清除本机历史'],
      defaultId: 0,
      cancelId: 0,
      message: '清除「' + basename(root) + '」的自动回放？',
      detail: '此操作无法撤销。项目文件、Agent 会话和手动导出的回放包都会保留。',
    })
    return result.response === 1 ? history!.clear(root) : history!.list(root)
  })
  ipcMain.handle('history:active', (e) => {
    trusted(e)
    const root = currentRoot()
    return !!(root && history?.observing(root))
  })
  ipcMain.handle('history:scene', (e, scene: CanvasScene, viewer?: string | null) => {
    trusted(e)
    if (scene?.root?.path === currentRoot()) history?.scene(scene, viewer)
  })
}
