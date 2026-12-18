import { z } from 'zod'
import '@core/pluginCsp'
import { healthSchema, type Health, artwork, catalogSchema, pluginError } from '@core/plugins'
import type { LayoutSnapshot, LayoutWrite, LayoutSaveResult } from '@core/directoryLayout'
import { contextBridge, ipcRenderer } from 'electron'
import { installWindowResize } from './windowResize'
import type { Entry, Resolved, Completion, MoveResult, MenuItem, DirectoryChange, FileClipboardState, PasteResult } from '@core/types'
import type { NewFileKind } from '@core/fileTemplates'
import type { FileTaskProgress } from '@core/fileTask'
import type { ApprovalMode, AgentAnswer, AgentEvent, AgentInstallation, AgentProvider, AgentSendInput, AgentModelRetry, AgentSession, AgentSnapshot } from '@core/agent'
import type { CsvAttachment, CsvSchema, CsvSchemaResult, CsvSnapshot } from '@core/csvTable'

import type {Seed,SeedHistory} from '@core/seed'
if (process.platform === 'darwin' && process.isMainFrame) {
  window.addEventListener('DOMContentLoaded', installWindowResize, { once: true })
}
import type { UpdateAction, UpdateState } from '@core/updates'

const api = {
  plugins: {
    leave: async (path: string) => z.boolean().parse(await ipcRenderer.invoke('plugin:leave', path)),
    preview: async (path: string, digest: string) =>
      artwork.nullable().parse(await ipcRenderer.invoke('plugin:preview', { path, digest })),
    manage: (request: import('@core/plugins').Management): Promise<import('@core/plugins').Catalog> =>
      ipcRenderer.invoke('plugin:manage', request).then(value => catalogSchema.parse(value)),
    action: (action: import('@core/plugins').PluginAction) => ipcRenderer.send('plugin:action', action),
    onHealth: (notify: (health: Health) => void) => {
      const handle = (_: Electron.IpcRendererEvent, raw: unknown) => {
        const parsed = healthSchema.safeParse(raw)
        if (parsed.success) notify(parsed.data)
      }
      ipcRenderer.on('plugin:health', handle)
      return () => { ipcRenderer.removeListener('plugin:health', handle) }
    },
    onDirty: (notify: (key: string, dirty: boolean) => void) => {
      const message = z.tuple([z.uuid(), z.boolean()])
      const handle = (_: Electron.IpcRendererEvent, ...values: unknown[]) => {
        const parsed = message.safeParse(values)
        if (parsed.success) notify(...parsed.data)
      }
      ipcRenderer.on('plugin:dirty', handle)
      return () => { ipcRenderer.removeListener('plugin:dirty', handle) }
    },
    onError: (notify: (key: string, reason: string) => void) => {
      const handle = (_: Electron.IpcRendererEvent, ...values: unknown[]) => {
        const message = pluginError.safeParse(values)
        if (message.success) notify(...message.data)
      }
      ipcRenderer.on('plugin:error', handle)
      return () => { ipcRenderer.removeListener('plugin:error', handle) }
    },
  },
  updates: {
    mounted: () => ipcRenderer.send('updates:mounted'),
    action: (action?: UpdateAction): Promise<UpdateState> => ipcRenderer.invoke('updates:action', action),
    listen: (fn: (state: UpdateState) => void) => {
      const handle = (_: Electron.IpcRendererEvent, state: UpdateState) => fn(state)
      ipcRenderer.on('updates:change', handle)
      return () => { ipcRenderer.removeListener('updates:change', handle) }
    },
  },
  mediaSettings: {
    read: (): Promise<import('@core/mediaSettings').MediaSettings> => ipcRenderer.invoke('media:settings'),
    save: (patch: import('@core/mediaSettings').MediaKeyPatch | null): Promise<import('@core/mediaSettings').MediaSettings> =>
      ipcRenderer.invoke('media:settings', patch),
    listen: (fn: () => void) => {
      const handle = () => fn()
      ipcRenderer.on('media:configured', handle)
      return () => { ipcRenderer.removeListener('media:configured', handle) }
    },
  },
  seeds:{
    jobs:(_root:string):Promise<import('@core/media').ProjectJob[]>=>ipcRenderer.invoke('seeds:jobs'),
    save:(dir:string,seed:Seed):Promise<string>=>ipcRenderer.invoke('seeds:save',dir,seed),
    update:(path:string,expected:Seed,next:Seed):Promise<string>=>ipcRenderer.invoke('seeds:update',path,expected,next),
    history:(path:string):Promise<SeedHistory>=>ipcRenderer.invoke('seeds:history',path),
    attach:(path:string,seed:Seed):Promise<void>=>ipcRenderer.invoke('seeds:attach',path,seed),
    snapshot:(id:string,index:number):Promise<Uint8Array>=>ipcRenderer.invoke('seeds:snapshot',id,index),
    capabilities:():Promise<import('@core/referenceVideo').MediaCapabilities>=>ipcRenderer.invoke('seeds:capabilities'),
    submit:(path:string,seed:Seed,sessionId?:string|null):Promise<boolean>=>ipcRenderer.invoke('seeds:submit',path,seed,sessionId),
    resume:(id:string):Promise<void>=>ipcRenderer.invoke('seeds:resume',id)
  },
  browser: {
    exportIpvise: (project: string, scope: import('@core/ipviseRoute').IpScope, originals: boolean): Promise<import('@core/ipviseRoute').IpExport | null> =>
      ipcRenderer.invoke('ipvise:export', project, scope, originals),
    finishIpvise: () => ipcRenderer.send('ipvise:finish'),
    onIpviseProgress: (listener: (v: import('@core/ipviseRoute').IpProgress) => void) => {
      const update = (_event: Electron.IpcRendererEvent, value: import('@core/ipviseRoute').IpProgress) => listener(value)
      ipcRenderer.on('ipvise:progress', update)
      return () => { ipcRenderer.removeListener('ipvise:progress', update) }
    },
    run: (request: import('@core/douyin').CaptureRequest | {kind:'open';url:string}):Promise<import('@core/douyin').CaptureResult|{opened:string}> => ipcRenderer.invoke('browser:run',request),
    onFocus: (listener:()=>void)=>{
      const update=()=>listener()
      ipcRenderer.on('browser:focus',update)
      return ()=>{ipcRenderer.removeListener('browser:focus',update)}
    },
    onProgress: (listener:(value:import('@core/douyin').CaptureProgress)=>void)=>{
      const update=(_event:Electron.IpcRendererEvent,value:import('@core/douyin').CaptureProgress)=>listener(value)
      ipcRenderer.on('browser:progress',update)
      return ()=>{ipcRenderer.removeListener('browser:progress',update)}
    },
    action: (action: import('@core/browser').BrowserAction) => ipcRenderer.send('browser:action', action),
    onState: (listener: (state: import('@core/browser').BrowserState) => void) => {
      const update = (_event: Electron.IpcRendererEvent, state: import('@core/browser').BrowserState) => listener(state)
      ipcRenderer.on('browser:state', update)
      return () => { ipcRenderer.removeListener('browser:state', update) }
    }
  },
  history: {
    open: ():Promise<void>=>ipcRenderer.invoke('history:open'),
    active: ():Promise<boolean>=>ipcRenderer.invoke('history:active'),
    scene: (scene:import('@core/canvasScene').CanvasScene,viewer?:string|null):Promise<void>=>ipcRenderer.invoke('history:scene',scene,viewer),
    subscribe:(listener:(on:boolean)=>void)=>{
      const receive=(_event:Electron.IpcRendererEvent,on:boolean)=>listener(on)
      ipcRenderer.on('history:active',receive)
      return ()=>ipcRenderer.removeListener('history:active',receive)
    }
  },
  recording: {
    status: (): Promise<import('@core/canvasScene').RecordingStatus> => ipcRenderer.invoke('recording:status'),
    start: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus> => ipcRenderer.invoke('recording:start', path, sessionId),
    resume: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus|null> => ipcRenderer.invoke('recording:resume', path, sessionId),
    scene: (scene: import('@core/canvasScene').CanvasScene, viewer?: string | null): Promise<void> => ipcRenderer.invoke('recording:scene', scene, viewer),
    stop: (): Promise<{ path: string; status: import('@core/canvasScene').RecordingStatus }> => ipcRenderer.invoke('recording:stop'),
    export: (): Promise<string | null> => ipcRenderer.invoke('recording:export'),
  } satisfies import('@core/canvasScene').RecordingHost,
  csv: {
    read: (path: string): Promise<CsvSnapshot> => ipcRenderer.invoke('csv:read', path),
    edit: (path: string, edit: import('@core/csvEdit').CsvEdit, revision: string): Promise<string> => ipcRenderer.invoke('csv:edit', path, edit, revision),
    saveSchema: (path: string, schema: CsvSchema, revision: string | null): Promise<CsvSchemaResult> => ipcRenderer.invoke('csv:schema', path, schema, revision),
    attachments: (path: string, references: string[]): Promise<CsvAttachment[]> => ipcRenderer.invoke('csv:attachments', path, references),
  },
  agent: {
    setup: (action: import('@core/codexSetup').SetupAction): Promise<import('@core/codexSetup').CodexSetup> =>
      ipcRenderer.invoke('agent:setup', action),
    cancelSetup: (): Promise<void> => ipcRenderer.invoke('agent:cancelSetup'),
    installGuide: (): Promise<void> => ipcRenderer.invoke('agent:installGuide'),
    openDirectory: (target: { project: string } | { sessionId: string }): Promise<void> => ipcRenderer.invoke('agent:openDirectory', target),
    revealSession: (id: string): Promise<void> => ipcRenderer.invoke('agent:revealSession', id),
    referenceFiles: (cwd: string): Promise<{ files: import('@core/agent').AgentReference[]; partial: boolean }> =>
      ipcRenderer.invoke('agent:referenceFiles', cwd),
    pickImages: (cwd: string): Promise<import('@core/agent').AgentReference[]> => ipcRenderer.invoke('agent:pickImages',cwd),
    snapshot: (): Promise<AgentSnapshot> => ipcRenderer.invoke('agent:snapshot'),
    detect: (provider?: AgentProvider): Promise<AgentInstallation[]> => ipcRenderer.invoke('agent:detect', provider),
    create: (provider: AgentProvider, cwd: string): Promise<AgentSession> => ipcRenderer.invoke('agent:create', provider, cwd),
    send: (input: AgentSendInput | AgentModelRetry): Promise<AgentSession> => ipcRenderer.invoke('agent:send', input),
    stopSequence: (sessionId: string, id: string): Promise<void> => ipcRenderer.invoke('agent:stopSequence', sessionId, id),
    stop: (sessionId: string): Promise<void> => ipcRenderer.invoke('agent:stop', sessionId),
    setApprovalMode: (sessionId: string, mode: ApprovalMode): Promise<void> => ipcRenderer.invoke('agent:approvalMode', sessionId, mode),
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
  searchProject: (request: import('@core/projectSearch').SearchRequest): Promise<import('@core/projectSearch').SearchPage> =>
    ipcRenderer.invoke('fs:search', request),
  list: (path: string): Promise<Entry[]> => ipcRenderer.invoke('fs:list', path),
  listUpdates: (path: string, names: string[]): Promise<import('@core/types').DirectoryUpdate | null> =>
    ipcRenderer.invoke('fs:listUpdates', path, names),
  watchDirectories: (root: string, paths: string[]): Promise<void> => ipcRenderer.invoke('fs:watch', root, paths),
  onDirectoryChange: (listener: (event: DirectoryChange) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, change: DirectoryChange) => listener(change)
    ipcRenderer.on('fs:changed', handler)
    return () => { ipcRenderer.removeListener('fs:changed', handler) }
  },
  thumb: (path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string): Promise<Uint8Array | null> =>
    ipcRenderer.invoke('fs:thumb', path, mtime, fileSize, size, fileType, id),
  reveal: (path: string): Promise<void> => ipcRenderer.invoke('fs:reveal', path),
  open: (path: string): Promise<string> => ipcRenderer.invoke('fs:open', path),
  platform: process.platform,
}

export type DesktopApi = typeof api
contextBridge.exposeInMainWorld('desktop', api)
