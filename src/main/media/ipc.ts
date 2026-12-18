import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { dirname, join } from 'node:path'
import type { Seed } from '@core/seed'
import { within } from './files'
import { saveSeed } from './seeds'
import type { MediaService } from './service'

export function registerSeedIpc(
  media: MediaService,
  currentRoot: () => string | null,
  trusted: (event: IpcMainInvokeEvent) => void,
  sameWorkspace: (id: string, cwd: string) => boolean
) {
  const root = (event: IpcMainInvokeEvent) => {
    trusted(event)
    const path = currentRoot()
    if (!path) throw new Error('请打开工作区')
    return path
  }
  media.onChange = (cwd, path) => {
    const base = currentRoot(),
      dir = dirname(join(cwd, path))
    if (!base || !within(base, dir)) return
    for (const win of BrowserWindow.getAllWindows())
      if (!win.webContents.isDestroyed()) win.webContents.send('fs:changed', { root: base, paths: [dir] })
  }
  ipcMain.handle('seeds:jobs', (e) => media.projectJobs(root(e)))
  ipcMain.handle('seeds:capabilities', (e) => {
    trusted(e)
    return media.capabilities()
  })
  ipcMain.handle('seeds:save', (e, dir: string, seed: Seed) => saveSeed(root(e), dir, seed))
  ipcMain.handle('seeds:update', (e, path: string, expected: Seed, next: Seed) =>
    media.updateSeed(root(e), path, expected, next)
  )
  ipcMain.handle('seeds:attach', (e, path: string, seed: Seed) => media.archive.attach(root(e), path, seed))
  ipcMain.handle('seeds:history', (e, path: string) => media.archive.history(root(e), path))
  ipcMain.handle('seeds:snapshot', (e, id: string, i: number) => media.archive.snapshot(root(e), id, i))
  ipcMain.handle('seeds:resume', async (e, id: string) => {
    await media.resume(root(e), id)
  })
  ipcMain.handle('seeds:submit', async (e, path: string, expected: Seed, sessionId?: string) => {
    const cwd = root(e)
    const linked = typeof sessionId === 'string' && sameWorkspace(sessionId, cwd) ? sessionId : undefined
    await media.submitSeed(cwd, path, expected, linked)
    return true
  })
}
