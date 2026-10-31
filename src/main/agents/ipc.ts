import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { AgentAnswer, AgentProvider, AgentSendInput } from '@core/agent'
import { AgentService } from './service'

export async function registerAgentIpc(currentRoot: () => string | null) {
  const service = new AgentService({ directory: app.getPath('userData'), currentRoot, emit: event => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send('agent:event', event)
  } })
  await service.initialize()
  const trusted = (event: IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Agent 仅接受客户端主界面的请求')
    const url = event.sender.getURL(), dev = process.env.ELECTRON_RENDERER_URL
    if (!(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))) throw new Error('Agent 请求来源无效')
  }
  ipcMain.handle('agent:snapshot', event => { trusted(event); return service.snapshot() })
  ipcMain.handle('agent:detect', event => { trusted(event); return service.detect() })
  ipcMain.handle('agent:create', (event, provider: AgentProvider, cwd: string) => { trusted(event); return service.create(provider, cwd) })
  ipcMain.handle('agent:send', (event, input: AgentSendInput) => { trusted(event); return service.send(input) })
  ipcMain.handle('agent:stop', (event, sessionId: string) => { trusted(event); service.stop(sessionId) })
  ipcMain.handle('agent:answer', (event, sessionId: string, requestId: string, answer: AgentAnswer) => { trusted(event); service.answer(sessionId, requestId, answer) })
  return service
}
