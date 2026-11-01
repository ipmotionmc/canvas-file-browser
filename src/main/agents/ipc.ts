import { app, BrowserWindow, ipcMain, dialog, type IpcMainInvokeEvent } from 'electron'
import type { AgentAnswer, AgentProvider, AgentSendInput } from '@core/agent'
import { promises as fs } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathWithin } from './files'
import { AgentService } from './service'
import { createMediaService } from '../media/bootstrap'

export async function registerAgentIpc(currentRoot: () => string | null) {
  const service = new AgentService({ directory: app.getPath('userData'), currentRoot, media:await createMediaService(app.getPath('userData')), emit: event => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send('agent:event', event)
  } })
  await service.initialize()
  const trusted = (event: IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Agent 仅接受客户端主界面的请求')
    const url = event.sender.getURL(), dev = process.env.ELECTRON_RENDERER_URL
    if (!(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))) throw new Error('Agent 请求来源无效')
  }
  ipcMain.handle('agent:pickImages', async (event, cwd: string) => {
    trusted(event)
    const canonical = await fs.realpath(cwd), root = currentRoot()
    if (!root || (!pathWithin(await fs.realpath(root), canonical) && !service.snapshot().sessions.some(s => s.cwd === canonical))) throw new Error('工作目录无效')
    const picked = await dialog.showOpenDialog({ title:'添加给 Agent 的参考图片', properties:['openFile','multiSelections'], filters:[{name:'图片',extensions:['png','jpg','jpeg','webp','gif']}] })
    if (picked.canceled) return []
    if (picked.filePaths.length > 12) throw new Error('一次最多添加 12 张参考图片')
    const result = []
    for (const original of picked.filePaths) {
      let path = await fs.realpath(original)
      if (!['.png','.jpg','.jpeg','.webp','.gif'].includes(extname(path).toLowerCase()) || (await fs.stat(path)).size > 12 * 1024 * 1024) throw new Error('请选择 12 MB 以内的图片')
      if (!pathWithin(canonical,path)) {
        const directory = join(canonical,'attachments'); await fs.mkdir(directory,{recursive:true})
        const target = join(directory,randomUUID().slice(0,8) + '-' + basename(path))
        await fs.copyFile(path,target,1); path = target
      }
      result.push({ path, name:basename(path), kind:'file' as const })
    }
    return result
  })
  ipcMain.handle('agent:snapshot', event => { trusted(event); return service.snapshot() })
  ipcMain.handle('agent:detect', event => { trusted(event); return service.detect() })
  ipcMain.handle('agent:create', (event, provider: AgentProvider, cwd: string) => { trusted(event); return service.create(provider, cwd) })
  ipcMain.handle('agent:send', (event, input: AgentSendInput) => { trusted(event); return service.send(input) })
  ipcMain.handle('agent:stop', (event, sessionId: string) => { trusted(event); service.stop(sessionId) })
  ipcMain.handle('agent:answer', (event, sessionId: string, requestId: string, answer: AgentAnswer) => { trusted(event); service.answer(sessionId, requestId, answer) })
  return service
}
