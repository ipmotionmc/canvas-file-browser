import { projectDir } from '../projectStorage'
import { MAX_REPLAY_FILE_BYTES } from '@core/replay/limits'
import { app, ipcMain, dialog } from 'electron'
import { promises as fs } from 'node:fs'
import { parseReplay } from '@core/operations'
import { exportFolder } from './export'
import { dirname, join } from 'node:path'
import type { CanvasScene } from '@core/canvasScene'
import { pathWithin } from '../pathWithin'
import type { RecordingService } from './service'

export function registerRecordingIpc(
  recording: RecordingService,
  currentRoot: () => string | null,
  ownsSession: (id: string, path: string) => boolean,
  stopped: () => unknown = () => {}
) {
  const validate = async (path: string, sessionId?: string) => {
    const root = currentRoot()
    if (!root || !pathWithin(await fs.realpath(root), await fs.realpath(path)))
      throw new Error('请选择画布内的录制目录')
    if (sessionId && !ownsSession(sessionId, path)) throw new Error('会话不属于录制目录')
  }
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    const dev = process.env.ELECTRON_RENDERER_URL,
      url = event.sender.getURL()
    if (
      event.senderFrame !== event.sender.mainFrame ||
      !(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))
    )
      throw new Error('录制请求来源无效')
  }
  ipcMain.handle('recording:status', (event) => {
    trusted(event)
    return recording.status()
  })
  ipcMain.handle('recording:start', async (event, path: string, sessionId?: string) => {
    trusted(event)
    await validate(path, sessionId)
    return recording.start(path, sessionId)
  })
  ipcMain.handle('recording:scene', (event, scene: CanvasScene, viewer?: string | null) => {
    trusted(event)
    recording.observeScene(scene, viewer)
  })
  ipcMain.handle('recording:stop', async (event) => {
    trusted(event)
    try { return await recording.stop() } finally { await stopped() }
  })
  ipcMain.handle('recording:resume', async (event, path: string, sessionId?: string) => {
    trusted(event)
    await validate(path, sessionId)
    const selected = await dialog.showOpenDialog({
      title: '选择要继续的原始录制',
      defaultPath: await projectDir(currentRoot()!, 'changesets').catch(()=>join(app.getPath('userData'), 'recordings')),
      properties: ['openFile','showHiddenFiles'],
      filters: [{ name: 'Canvas replay', extensions: ['json'] }],
    })
    if (selected.canceled) return null
    const stat = await fs.stat(selected.filePaths[0])
    if (stat.size > MAX_REPLAY_FILE_BYTES) throw new Error('回放文件过大')
    return recording.resume(path, JSON.parse(await fs.readFile(selected.filePaths[0], 'utf8')), sessionId, dirname(selected.filePaths[0]))
  })
  ipcMain.handle('recording:export', async (event) => {
    trusted(event)
    const path = recording.status().path
    if (!path) throw new Error('请先结束录制')
    const bundle = parseReplay(JSON.parse(await fs.readFile(path, 'utf8')), {allowExternal:true})
    if (Object.values(bundle.resources).some(r => r.encoding === 'external')) {
      const selected = await dialog.showOpenDialog({title: '选择回放文件夹的存放位置', properties:['openDirectory','createDirectory']})
      if (selected.canceled) return null
      return exportFolder(bundle, dirname(path), join(selected.filePaths[0], '创作回放-' + Date.now()))
    }
    const picked = await dialog.showSaveDialog({ title: '导出官网回放包', defaultPath: '创作过程.canvas-replay.json' })
    if (!picked.canceled && picked.filePath) {
      await fs.copyFile(path, picked.filePath)
      return picked.filePath
    }
    return null
  })
}
