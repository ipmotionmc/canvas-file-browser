import type { LayoutSnapshot, LayoutWrite, LayoutSaveResult } from '@core/directoryLayout'
import { contextBridge, ipcRenderer } from 'electron'
import type { Entry, Resolved, Completion, MoveResult, MenuItem, DirectoryChange, FileClipboardState, PasteResult } from '@core/types'
import type { NewFileKind } from '@core/fileTemplates'
import type { FileTaskProgress } from '@core/fileTask'

const api = {
  readLayout: (path: string): Promise<LayoutSnapshot> => ipcRenderer.invoke('layout:read', path),
  saveLayouts: (writes: LayoutWrite[]): Promise<LayoutSaveResult> => ipcRenderer.invoke('layout:save', writes),
  root: (): Promise<Entry | null> => ipcRenderer.invoke('fs:root'),
  pickRoot: (): Promise<Entry | null> => ipcRenderer.invoke('fs:pickRoot'),
  resolve: (input: string): Promise<Resolved> => ipcRenderer.invoke('fs:resolve', input),
  complete: (input: string): Promise<Completion> => ipcRenderer.invoke('fs:complete', input),
  setRoot: (path: string): Promise<Entry | null> => ipcRenderer.invoke('fs:setRoot', path),
  move: (src: string, destDir: string, exactName?: string): Promise<MoveResult> => ipcRenderer.invoke('fs:move', src, destDir, exactName),
  mkdir: (dir: string, name?: string): Promise<MoveResult> => ipcRenderer.invoke('fs:mkdir', dir, name),
  rename: (src: string, name: string): Promise<MoveResult> => ipcRenderer.invoke('fs:rename', src, name),
  rmdirEmpty: (path: string): Promise<MoveResult> => ipcRenderer.invoke('fs:rmdirEmpty', path),
  createFile: (dir: string, kind: NewFileKind): Promise<MoveResult> => ipcRenderer.invoke('fs:createFile', dir, kind),
  trash: (path: string, expectedRevision?: string): Promise<MoveResult> => ipcRenderer.invoke('fs:trash', path, expectedRevision),
  copyFiles: (path: string, mode: 'copy' | 'cut'): Promise<MoveResult> => ipcRenderer.invoke('clip:files', path, mode),
  fileClipboardState: (): Promise<FileClipboardState> => ipcRenderer.invoke('clip:state'),
  pasteFiles: (dir: string): Promise<PasteResult> => ipcRenderer.invoke('clip:paste', dir),
  currentFileTask: (): Promise<FileTaskProgress | null> => ipcRenderer.invoke('fs:currentTask'),
  onFileTask: (listener: (task: FileTaskProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, task: FileTaskProgress) => listener(task)
    ipcRenderer.on('fs:taskProgress', handler)
    return () => { ipcRenderer.removeListener('fs:taskProgress', handler) }
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('clip:write', text),
  popupMenu: (items: MenuItem[], x: number, y: number): Promise<string | null> => ipcRenderer.invoke('menu:popup', items, x, y),
  list: (path: string): Promise<Entry[]> => ipcRenderer.invoke('fs:list', path),
  watchDirectories: (root: string, paths: string[]): Promise<void> => ipcRenderer.invoke('fs:watch', root, paths),
  onDirectoryChange: (listener: (event: DirectoryChange) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, change: DirectoryChange) => listener(change)
    ipcRenderer.on('fs:changed', handler)
    return () => { ipcRenderer.removeListener('fs:changed', handler) }
  },
  thumb: (path: string, mtime: number, fileSize: number, size: number, fileType: string): Promise<Uint8Array | null> =>
    ipcRenderer.invoke('fs:thumb', path, mtime, fileSize, size, fileType),
  reveal: (path: string): Promise<void> => ipcRenderer.invoke('fs:reveal', path),
  open: (path: string): Promise<string> => ipcRenderer.invoke('fs:open', path),
  platform: process.platform,
}

export type DesktopApi = typeof api
contextBridge.exposeInMainWorld('desktop', api)
