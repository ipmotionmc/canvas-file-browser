import type { LayoutSnapshot, LayoutWrite, LayoutSaveResult } from '@core/directoryLayout'
import { contextBridge, ipcRenderer } from 'electron'
import type { Entry, Resolved, Completion, MoveResult, MenuItem, DirectoryChange, FileClipboardState, PasteResult } from '@core/types'
import type { NewFileKind } from '@core/fileTemplates'
import type { FileTaskProgress } from '@core/fileTask'
import type { AgentAnswer, AgentEvent, AgentInstallation, AgentProvider, AgentSendInput, AgentSession, AgentSnapshot } from '@core/agent'
import type { CsvAttachment, CsvSchema, CsvSchemaResult, CsvSnapshot } from '@core/csvTable'

const api = {
  recording: {
    status: (): Promise<import('@core/canvasScene').RecordingStatus> => ipcRenderer.invoke('recording:status'),
    start: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus> => ipcRenderer.invoke('recording:start', path, sessionId),
    resume: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus|null> => ipcRenderer.invoke('recording:resume', path, sessionId),
    scene: (scene: import('@core/canvasScene').CanvasScene, viewer?: string | null): Promise<void> => ipcRenderer.invoke('recording:scene', scene, viewer),
    stop: (): Promise<{ path: string; status: import('@core/canvasScene').RecordingStatus }> => ipcRenderer.invoke('recording:stop'),
    export: (): Promise<string | null> => ipcRenderer.invoke('recording:export'),
  },
  csv: {
    read: (path: string): Promise<CsvSnapshot> => ipcRenderer.invoke('csv:read', path),
    saveSchema: (path: string, schema: CsvSchema, revision: string | null): Promise<CsvSchemaResult> => ipcRenderer.invoke('csv:schema', path, schema, revision),
    attachments: (path: string, references: string[]): Promise<CsvAttachment[]> => ipcRenderer.invoke('csv:attachments', path, references),
  },
  agent: {
    pickImages: (cwd: string): Promise<import('@core/agent').AgentReference[]> => ipcRenderer.invoke('agent:pickImages',cwd),
    snapshot: (): Promise<AgentSnapshot> => ipcRenderer.invoke('agent:snapshot'),
    detect: (): Promise<AgentInstallation[]> => ipcRenderer.invoke('agent:detect'),
    create: (provider: AgentProvider, cwd: string): Promise<AgentSession> => ipcRenderer.invoke('agent:create', provider, cwd),
    send: (input: AgentSendInput): Promise<AgentSession> => ipcRenderer.invoke('agent:send', input),
    stop: (sessionId: string): Promise<void> => ipcRenderer.invoke('agent:stop', sessionId),
    answer: (sessionId: string, requestId: string, answer: AgentAnswer): Promise<void> => ipcRenderer.invoke('agent:answer', sessionId, requestId, answer),
    onEvent: (listener: (event: AgentEvent) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, event: AgentEvent) => listener(event)
      ipcRenderer.on('agent:event', handler)
      return () => { ipcRenderer.removeListener('agent:event', handler) }
    },
  },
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
