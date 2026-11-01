import { MAX_REPLAY_FILE_BYTES } from '@core/replay/limits'
import { app, ipcMain, dialog } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CanvasScene } from '@core/canvasScene'
import type { AgentService } from '../agents/service'
import { pathWithin } from '../agents/files'
import { RecordingService } from './service'

export function registerRecordingIpc(currentRoot: () => string | null, agents: AgentService) {
  const recording = new RecordingService(join(app.getPath('userData'), 'recordings'))
  agents.observe = session => recording.observeSession(session)
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    const dev = process.env.ELECTRON_RENDERER_URL, url = event.sender.getURL()
    if (event.senderFrame !== event.sender.mainFrame || !(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))) throw new Error('录制请求来源无效')
  }
  ipcMain.handle('recording:status', event => { trusted(event); return recording.status() })
  ipcMain.handle('recording:start', async (event, path: string, sessionId?: string) => {
    trusted(event)
    const root = currentRoot()
    if (!root || !pathWithin(await fs.realpath(root), await fs.realpath(path))) throw new Error('请选择画布内的录制目录')
    if (sessionId && !agents.snapshot().sessions.some(s => s.id === sessionId && s.cwd === path)) throw new Error('会话不属于录制目录')
    return recording.start(path,sessionId)
  })
  ipcMain.handle('recording:scene', (event, scene: CanvasScene, viewer?: string | null) => { trusted(event); recording.observeScene(scene, viewer) })
  ipcMain.handle('recording:stop', async event => { trusted(event); return recording.stop() })
  ipcMain.handle('recording:resume', async(event,path:string,sessionId?:string)=>{
    trusted(event)
    const root=currentRoot()
    if(!root || !pathWithin(await fs.realpath(root),await fs.realpath(path)))throw new Error('请选择画布内的录制目录')
    if(sessionId && !agents.snapshot().sessions.some(s=>s.id===sessionId && s.cwd===path))throw new Error('会话不属于录制目录')
    const selected=await dialog.showOpenDialog({title:'选择要继续的原始录制',defaultPath:join(app.getPath('userData'),'recordings'),properties:['openFile'],filters:[{name:'Canvas replay',extensions:['json']}]})
    if(selected.canceled)return null
    const stat=await fs.stat(selected.filePaths[0]);if(stat.size>MAX_REPLAY_FILE_BYTES)throw new Error('回放文件过大')
    return recording.resume(path,JSON.parse(await fs.readFile(selected.filePaths[0],'utf8')),sessionId)
  })
  ipcMain.handle('recording:export', async event => {
    trusted(event)
    const path = recording.status().path
    if (!path) throw new Error('请先结束录制')
    const picked = await dialog.showSaveDialog({ title:'导出官网回放包', defaultPath:'创作过程.canvas-replay.json' })
    if (!picked.canceled && picked.filePath) { await fs.copyFile(path, picked.filePath); return picked.filePath }
    return null
  })
  return recording
}
