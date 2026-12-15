import { contextBridge, ipcRenderer } from 'electron'
import type { ProjectHistory } from '@core/replay/history'
import type { ReplayBundle, TimeSegment } from '@core/operations'
const historyApi = {
  list: (): Promise<ProjectHistory> => ipcRenderer.invoke('history:list'),
  read: (id: string): Promise<ReplayBundle> => ipcRenderer.invoke('history:read', id),
  exportFolder: (id: string, count: number, segments: TimeSegment[]): Promise<boolean> =>
    ipcRenderer.invoke('history:export', id, count, segments),
  configure: (on: boolean): Promise<ProjectHistory> => ipcRenderer.invoke('history:configure', on),
  clear: (): Promise<ProjectHistory> => ipcRenderer.invoke('history:clear'),
}
contextBridge.exposeInMainWorld('projectHistory', historyApi)
declare global {
  interface Window {
    projectHistory: typeof historyApi
  }
}
