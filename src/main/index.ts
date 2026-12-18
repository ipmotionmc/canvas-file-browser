/// <reference types="electron-vite/node" />
import { fileURLToPath } from 'node:url'
import appIcon from '../brand/app-icon.png?asset'
import { PRODUCT_NAME } from '@core/brand'
import { ProjectHistoryService } from './recording/history'
import { ReplayJournal } from './recording/journal'
import { registerHistoryIpc } from './recording/historyIpc'
import { localSearch } from './projectSearch'
import { SearchIndex } from '@core/searchIndex'
import { examples } from './plugins/examples'
import { PluginHost } from './plugins/host'
import { pluginScheme } from './plugins/runtime'
import { attachBrowser } from './browser'
import { attachWindowResize } from './windowResize'
import { readProjectLayout, saveProjectLayouts } from './projectLayout'
import { layoutDirectoryInRoot } from './layoutRepository'
import type { LayoutWrite } from '@core/directoryLayout'
import { app, safeStorage, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { dirname, join, relative, isAbsolute, resolve } from 'node:path'
import { streamFile } from './streamFile'
import { listDir, listUpdates, statEntry, resolveInput, complete } from './localSource'
import type { MenuItem } from '@core/types'
import type { NewFileKind } from '@core/fileTemplates'
import { taskFinished, type FileTaskProgress } from '@core/fileTask'
import { FileOperations } from './fileOperations'
import { fileClipboard } from './fileClipboard'
import { thumbnail } from './thumbs'
import { DirectoryWatcher } from './directoryWatcher'
import { RecordingService } from './recording/service'
import { registerRecordingIpc } from './recording/ipc'
import { registerAgentIpc } from './agents/ipc'
import type { AgentService } from './agents/service'
import { CsvRepository } from './csvRepository'
import type { CsvSchema } from '@core/csvTable'

import { configureProfile } from './profile'
import type { UpdateStore } from './updates/store'
import { registerUpdates } from './updates/service'

configureProfile()
let release: UpdateStore | undefined
let attachUpdates: ReturnType<typeof registerUpdates> | undefined
export function useRelease(store: UpdateStore) { release = store }

// 原文件通过自定义协议给渲染进程，支持 Range，视频可以拖进度
const SCHEME = 'cfb'
protocol.registerSchemesAsPrivileged([
  { scheme: pluginScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

const configFile = () => join(app.getPath('userData'), 'config.json')
let rootPath: string | null = null
const plugins = new PluginHost(app.getPath('userData'), () => rootPath, examples)
let agents: AgentService | undefined
let browserTask: ReturnType<typeof attachBrowser> | undefined
let automatic: ProjectHistoryService | undefined
function historyStatus() {
  const active = !!rootPath && !!automatic?.observing(rootPath)
  for (const win of BrowserWindow.getAllWindows())
    if (!win.webContents.isDestroyed()) win.webContents.send('history:active',active)
}
let recording: RecordingService | undefined
const watchers = new Map<number, DirectoryWatcher>()
const fileOps = new FileOperations(() => rootPath, fileClipboard, path => shell.trashItem(path))
const csvFiles = new CsvRepository(() => rootPath)
const fileTasks = new WeakMap<Electron.WebContents, FileTaskProgress>()
const progressFor = (sender: Electron.WebContents) => (task: FileTaskProgress) => {
  if (sender.isDestroyed()) return
  fileTasks.set(sender, task)
  sender.send('fs:taskProgress', task)
}

function resetWatchers() {
  plugins.reset()
  for (const watcher of watchers.values()) {
    if (rootPath) watcher.reset(rootPath)
    else watcher.dispose()
  }
}

async function loadConfig() {
  try { rootPath = JSON.parse(await fs.readFile(configFile(), 'utf8')).root ?? null } catch { rootPath = null }
  if (rootPath) { try { rootPath = await fs.realpath(rootPath); if (!(await fs.stat(rootPath)).isDirectory()) rootPath = null } catch { rootPath = null } }
}
async function saveConfig() {
  await fs.writeFile(configFile(), JSON.stringify({ root: rootPath }, null, 2))
}

/** 只允许访问当前根目录之内的路径 */
function inRoot(p: string): boolean {
  if (!rootPath) return false
  const rel = relative(rootPath, resolve(p))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(/[/\\]/).includes('.canvas'))
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac',
}

// 页面来自 file:// 或 dev server，对 cfb:// 属于跨源；只读、且只给根目录内的文件，放开即可
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length' }

async function serveFile(req: Request): Promise<Response> {
  const res = await serveFileInner(req)
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v)
  return res
}

async function serveFileInner(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  const url = new URL(req.url)
  const p = decodeURIComponent(url.pathname.slice(1))
  if (!inRoot(p)) return new Response('forbidden', { status: 403 })
  let st
  try { st = await fs.stat(p) } catch { return new Response('not found', { status: 404 }) }
  if (!st.isFile()) return new Response('not a file', { status: 400 })
  const type = MIME[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
  return streamFile(req, p, type, st.size)
}

import { MediaSettingsStore } from './media/settings'
import { CloudMediaProvider } from './media/provider'
import { loadMediaConfig } from './media/credentials'
import {createMediaService} from './media/bootstrap'
import type {MediaService} from './media/service'
function registerIpc(media:MediaService) {
  // A direct tab lookup has no sibling metadata. Enrich only matching media
  // files and nearby seed records, without traversing any project subtrees.
  plugins.isPaired = async (root, entry) => {
    const dir = dirname(entry.path)
    const names = (await fs.readdir(dir)).filter(name => !name.startsWith('.') && name.toLowerCase().endsWith('.seed.json'))
    if (!names.length) return false
    const items = [entry]
    for (let i = 0; i < names.length; i += 16) {
      const seeds = await Promise.all(names.slice(i, i + 16).map(name => statEntry(join(dir, name), false)))
      for (const seed of seeds) if (seed?.kind === 'file') items.push(seed)
    }
    return (await media.cards(root, items)).some(seed => seed.seed?.result === entry.name)
  }
  ipcMain.handle('csv:read', (_event, path: string) => csvFiles.read(path))
  ipcMain.handle('csv:edit', async (_event, path: string, edit: import('@core/csvEdit').CsvEdit, revision: string) => {
    const root = rootPath
    await automatic?.beforeEdit(root, path)
    const result = await csvFiles.edit(path,edit,revision)
    automatic?.edit(root,[path])
    return result
  })
  ipcMain.handle('csv:schema', (_event, path: string, schema: CsvSchema, revision: string | null) => csvFiles.save(path, schema, revision))
  ipcMain.handle('csv:attachments', (_event, path: string, references: string[]) => csvFiles.attachments(path, references))
  ipcMain.handle('layout:read', async (_e, dir: string) => {
    if (!rootPath || !inRoot(dir)) throw new Error('布局目录不在当前素材库内')
    await layoutDirectoryInRoot(rootPath, dir)
    return readProjectLayout(dir)
  })
  ipcMain.handle('layout:save', async (_e, writes: LayoutWrite[]) => {
    try {
      if (!rootPath || !Array.isArray(writes) || writes.length > 128) throw new Error('布局保存请求无效')
      const currentRoot = rootPath
      for (const w of writes) {
        if (!inRoot(w.path)) throw new Error('布局目录不在当前素材库内')
        await layoutDirectoryInRoot(currentRoot, w.path)
      }
      if (rootPath !== currentRoot) throw new Error('素材库已切换，请重试')
      return await saveProjectLayouts(writes)
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
  })
  // The root is immediately listed by the canvas. Counting it here would
  // block the project switch on a second full directory enumeration.
  ipcMain.handle('fs:root', async () => (rootPath ? statEntry(rootPath, false) : null))
  ipcMain.handle('fs:pickRoot', async e => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: '选择项目文件夹', buttonLabel: '用作项目目录' })
    if (r.canceled || !r.filePaths[0]) return null
    const selected = await fs.realpath(r.filePaths[0])
    await agents?.openProject(selected)
    rootPath = selected
    historyStatus()
    resetWatchers()
    await saveConfig()
    return statEntry(rootPath, false)
  })
  ipcMain.handle('fs:resolve', async (_e, input: string) => {
    const root = rootPath
    const result = await resolveInput(input, root, root ? await plugins.folders(root) : undefined)
    if (root && result.inRoot && !result.hidden && result.entry && result.path !== root)
      await plugins.files(root, [result.entry], true)
    return result
  })
  ipcMain.handle('fs:complete', (_e, input: string) => complete(input, rootPath))
  ipcMain.handle('fs:setRoot', async (_e, p: string) => {
    p = await fs.realpath(p).catch(()=>p)
    const st = await statEntry(p, false)
    if (!st || st.kind !== 'dir') return null
    await agents?.openProject(p)
    rootPath = p
    historyStatus()
    resetWatchers()
    await saveConfig()
    return st
  })
  ipcMain.handle('fs:move', async (e, src: string, destDir: string, exactName?: string) => {
    const root = rootPath
    await automatic?.beforeEdit(root, src)
    const result = await fileOps.move(src,destDir,exactName,progressFor(e.sender))
    if(result.ok) automatic?.edit(root,[src,result.path])
    return result
  })
  ipcMain.handle('fs:mkdir', (_e, dir: string, name?: string) => fileOps.createFolder(dir, name))
  ipcMain.handle('fs:rename', async (_e, src: string, name: string) => {
    const root = rootPath
    await automatic?.beforeEdit(root, src)
    const result = await fileOps.rename(src,name)
    if(result.ok) automatic?.edit(root,[src,result.path])
    return result
  })
  ipcMain.handle('fs:rmdirEmpty', (_e, p: string) => fileOps.removeEmptyFolder(p))
  ipcMain.handle('fs:createFile', async (_e, dir: string, kind: NewFileKind) => {
    const root = rootPath
    const result = await fileOps.createFile(dir,kind)
    if (result.ok && result.path) automatic?.edit(root,[result.path])
    return result
  })
  ipcMain.handle('fs:trash', (e, path: string, expectedRevision?: string) => fileOps.trash(path, expectedRevision, progressFor(e.sender)))
  ipcMain.handle('clip:files', (_e, path: string, mode: 'copy' | 'cut') => fileOps.copy(path, mode))
  ipcMain.handle('clip:state', () => fileOps.clipboardState())
  ipcMain.handle('clip:paste', async (e, dir: string) => {
    const root = rootPath
    const result = await fileOps.paste(dir,progressFor(e.sender))
    automatic?.edit(root,result.completed.map(c=>c.path))
    return result
  })
  ipcMain.handle('fs:currentTask', e => {
    const task = fileTasks.get(e.sender)
    return task && !taskFinished(task) ? task : null
  })
  ipcMain.handle('clip:write', (_e, text: string) => clipboard.writeText(String(text)))
  // 原生右键菜单：点了哪项就返回它的 id，直接关掉返回 null
  ipcMain.handle('menu:popup', (e, items: MenuItem[], x: number, y: number) => new Promise<string | null>(done => {
    let settled = false
    const finish = (v: string | null) => { if (!settled) { settled = true; done(v) } }
    const template = (items: MenuItem[]): Electron.MenuItemConstructorOptions[] => items.map(it => 'type' in it
      ? { type: 'separator' as const }
      : { label: it.label, enabled: it.enabled !== false, accelerator: it.accelerator, registerAccelerator: false,
          ...(it.submenu ? { submenu: template(it.submenu) } : { click: () => finish(it.id) }) })
    const menu = Menu.buildFromTemplate(template(items))
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    // 菜单关闭的回调可能先于 click 触发，稍等再按"没选"处理
    menu.popup({ window: win, x: Math.round(x), y: Math.round(y), callback: () => setTimeout(() => finish(null), 80) })
  }))
  const searches = new SearchIndex()
  ipcMain.handle('fs:search', async (event, request: import('@core/projectSearch').SearchRequest) => {
    const root = rootPath
    if (!root) throw Error('请先打开项目')
    const result = await searches.page(JSON.stringify([event.sender.id,root]), request, localSearch(root,media))
    if (root !== rootPath) throw Error('项目已切换')
    return result
  })
  ipcMain.handle('fs:list', async (_e, p: string) => {
    if (!inRoot(p)) throw new Error('路径不在当前根目录内')
    const root=rootPath!
    const items=await listDir(p, await plugins.folders(root))
    return plugins.files(root, await media.cards(root,items))
  })
  ipcMain.handle('fs:listUpdates', async (_e, p: string, names: string[]) => {
    if (!inRoot(p)) throw new Error('路径不在当前根目录内')
    const root = rootPath!
    const update = await listUpdates(p, names)
    if (!update || root !== rootPath) return null
    return { names: update.names, changed: await plugins.files(root, await media.cards(root, update.changed)) }
  })
  ipcMain.handle('fs:watch', (e, root: string, paths: string[]) => {
    if (!rootPath || root !== rootPath || !Array.isArray(paths)) return
    let watcher = watchers.get(e.sender.id)
    if (!watcher) {
      watcher = new DirectoryWatcher(rootPath, event => {
        if (!e.sender.isDestroyed()) e.sender.send('fs:changed', event)
        automatic?.changed(event)
      })
      const id = e.sender.id
      watchers.set(id, watcher)
      e.sender.once('destroyed', () => { watchers.get(id)?.dispose(); watchers.delete(id) })
    }
    return watcher.setDirectories(paths.filter(p => typeof p === 'string' && inRoot(p)).slice(0, 4096))
  })
  ipcMain.handle('fs:thumb', async (_e, p: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string) => {
    if (!inRoot(p)) return null
    return thumbnail(p, mtime, fileSize, size, fileType, id)
  })
  ipcMain.handle('fs:reveal', (_e, p: string) => { if (inRoot(p)) shell.showItemInFolder(p) })
  ipcMain.handle('fs:open', (_e, p: string) => { if (inRoot(p)) return shell.openPath(p) })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 640, minHeight: 480,
    backgroundColor: '#f5f6f8',
    title: PRODUCT_NAME,
    icon: appIcon,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  attachUpdates?.(win)
  attachWindowResize(win)
  plugins.attach(win)
  const task = browserTask = attachBrowser(win, () => rootPath)
  win.once('closed', () => { if (browserTask === task) browserTask = undefined })
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

// Only the primary process may open the session database and resume media jobs.
if (!app.hasSingleInstanceLock() && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else if (agents && recording && !shuttingDown) {
      createWindow()
    }
  })
  void app.whenReady().then(startWorkspace)
}

async function startWorkspace() {
  app.dock?.setIcon(appIcon)
  await loadConfig()
  protocol.handle(SCHEME, serveFile)
  const capture = recording = new RecordingService(join(app.getPath('userData'), 'recordings'), () => rootPath)
  try {
    automatic = new ProjectHistoryService(new ReplayJournal(join(app.getPath('userData'),'project-history')),historyStatus)
  } catch (error) { console.warn('Automatic project history unavailable', error) }
  registerHistoryIpc(automatic, () => rootPath)
  const userData = app.getPath('userData')
  const config = await loadMediaConfig(userData)
  const keys = new MediaSettingsStore(userData, config.credentials, safeStorage)
  const media = await createMediaService(userData, (cwd, sessionId, fact) => {
    capture.observeGeneration(cwd, fact, sessionId)
    automatic?.generation(rootPath, cwd, fact)
  }, { credentials: keys.credentials, protectedPaths: [...config.protectedPaths, keys.path] })
  ipcMain.handle('media:settings', (event, patch?: unknown) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    const url = new URL(event.sender.getURL())
    if (event.senderFrame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender) ||
        (dev ? url.origin !== new URL(dev).origin : url.protocol !== 'file:' ||
          fileURLToPath(url) !== join(__dirname, '../renderer/index.html'))) throw Error('Invalid sender')
    if (patch === undefined) return keys.status()
    if (media.hasActiveJobs) return keys.status('busy')
    const updated = keys.save(patch)
    if (!updated.error) {
      media.replaceProvider(new CloudMediaProvider(keys.credentials))
      event.sender.send('media:configured')
    }
    return updated
  })
  registerIpc(media)
  attachUpdates = registerUpdates(release, () =>
    shuttingDown || !!agents?.hasActiveRuns || capture.status().active || media.hasActiveJobs ||
    BrowserWindow.getAllWindows().some(win => {
      const task = fileTasks.get(win.webContents)
      return task && !taskFinished(task)
    }))
  agents = await registerAgentIpc(() => rootPath,media, async (...args) => {
    if (!browserTask) throw Error('请打开客户端工作区')
    return browserTask(...args)
  }, async (...args) => {
    if (!browserTask) throw Error('请打开客户端工作区')
    return browserTask.web(...args)
  })
  agents.subscribe(session => capture.observeSession(session))
  agents.subscribe(session => automatic?.session(session))
  registerRecordingIpc(capture, () => rootPath, (id, cwd) =>
    !!agents?.snapshot().sessions.some(session => session.id === id && session.cwd === cwd))
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
let shuttingDown = false
app.on('before-quit', event => {
  for (const watcher of watchers.values()) watcher.dispose()
  if (!shuttingDown && agents) {
    event.preventDefault(); shuttingDown = true
    void agents.dispose()
      .catch(error => console.error('Unable to save agent sessions', error))
      .then(() => Promise.all([recording?.flush(),automatic?.close()]))
      .catch(error => console.error('Unable to save replay', error))
      .finally(() => app.quit())
  }
})
