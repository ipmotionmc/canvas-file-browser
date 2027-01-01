/// <reference types="electron-vite/node" />
import { fileURLToPath } from 'node:url'
import appIcon from '../brand/app-icon.png?asset'
import { PRODUCT_NAME } from '@core/brand'
import { registerHistoryIpc } from './recording/historyIpc'
import { attachBrowser } from './browser'
import { attachWindowFrame, frameArguments, frameOptions } from './windowFrame'
import { attachWindowResize } from './windowResize'
import { PAGE } from './httpHost'
import { phoneAccess } from './phone/service'
import { app, powerSaveBlocker, safeStorage, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, protocol, session, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { userInfo } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type { Caller, Registry } from './host'
import { Workspace } from './workspace'
import { claimWorkspace } from './workspaceLock'
import { fileClipboard } from './fileClipboard'
import { thumbnail } from './thumbs'
import { shrinkPicture } from './agents/shrinkPicture'
import { registerRecordingIpc } from './recording/ipc'
import { registerNativeAgentIpc } from './agents/nativeIpc'

import { configureProfile } from './profile'
import { version } from '../../package.json'
import { pluginPublicKey } from './plugins/catalog'
import type { UpdateStore } from './updates/store'
import { installOnStart, registerUpdates } from './updates/service'
import { configureRuntime, Runtime, runtimeRoot } from './runtime/service'
import { systemBinary } from './media/ffmpeg'
import { startDiagnostics } from './diagnostics/service'
import { startUsageReports } from './usageReports/service'
import { sampleProject } from './sample'

configureProfile()
let release: UpdateStore | undefined
let attachUpdates: ReturnType<typeof registerUpdates> | undefined
export function useRelease(store: UpdateStore) { release = store }

// 原文件通过自定义协议给渲染进程，支持 Range，视频可以拖进度
const SCHEME = 'cfb'
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

let workspace: Workspace | undefined
let diagnostics: ReturnType<typeof startDiagnostics> | undefined
let usage: ReturnType<typeof startUsageReports> | undefined
let browserTask: ReturnType<typeof attachBrowser> | undefined

const callers = new WeakMap<Electron.WebContents, Caller>()
function callerFor(sender: Electron.WebContents) {
  let caller = callers.get(sender)
  if (!caller) {
    caller = {
      id: String(sender.id),
      send: (channel, ...args) => { if (!sender.isDestroyed()) sender.send(channel, ...args) },
      onClose: listener => { sender.once('destroyed', listener) },
    }
    callers.set(sender, caller)
  }
  return caller
}
function mainWindow(event: Electron.IpcMainInvokeEvent) {
  const dev = process.env.ELECTRON_RENDERER_URL
  const url = new URL(event.sender.getURL()), win = BrowserWindow.fromWebContents(event.sender)
  if (event.senderFrame !== event.sender.mainFrame || !win || (dev ? url.origin !== new URL(dev).origin || url.pathname === '/history.html'
    : url.protocol !== 'file:' || fileURLToPath(url) !== join(__dirname, '../renderer/index.html'))) throw Error('Invalid sender')
  return win
}
// Every shared handler accepts requests from the workbench window only.
const registry: Registry = {
  handle: (channel, handler) => {
    phone.collect.handle(channel, handler)
    ipcMain.handle(channel, async (event, ...args) => {
      mainWindow(event)
      if (channel === 'fs:setRoot' && args[0] !== workspace?.root) await phone.settle()
      const value = await handler(callerFor(event.sender), ...args)
      if (channel === 'fs:setRoot' && value) phone.broadcast('project:changed', value)
      return value
    })
  },
}
const toWindows = (channel: string, ...args: unknown[]) => {
  for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
}
const broadcast = (channel: string, ...args: unknown[]) => { toWindows(channel, ...args); phone.broadcast(channel, ...args) }

let workbench: BrowserWindow | undefined, asked = 0
const settled = new Map<number, (reason?: string) => void>()
/** Before a phone opens another project: the computer puts away what is being written, or says why it cannot. */
const settleDesk = () => new Promise<void>((done, fail) => {
  if (!workbench) return done()
  const id = ++asked, end = (reason?: string) => { clearTimeout(timer); settled.delete(id); if (reason) fail(Error(reason)); else done() }
  const timer = setTimeout(() => end('电脑没有回应，请稍后再试'), 5000)
  settled.set(id, end)
  workbench.webContents.send('project:settle', id)
})
let awake: number | undefined
/** The pages phones and colleagues get. A development run hands on what its dev server makes, so changes show there as well. */
const phonePage = async (path: string) => {
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) {
    const response = await fetch(new URL(path, dev))
    return response.ok ? { type: response.headers.get('content-type') ?? 'application/octet-stream', data: new Uint8Array(await response.arrayBuffer()) } : null
  }
  const name = path.split('?')[0]
  if (name !== '/web.html' && name !== '/guest.html' && !/^\/assets\/[\w.-]+$/.test(name)) return null
  const data = await fs.readFile(join(__dirname, '../renderer', name)).catch(() => null)
  return data && { type: PAGE[extname(name)] ?? 'application/octet-stream', data }
}
const phone = phoneAccess({
  directory: app.getPath('userData'), platform: process.platform, notify: toWindows, page: phonePage, inlineScripts: !!process.env.ELECTRON_RENDERER_URL,
  shared: keys => workspace?.plugins.shared(keys) ?? [], owner: () => userInfo().username,
  serve: (...args) => workspace!.serve(...args), pluginOpen: token => workspace?.plugins.isOpen(token) ?? false,
  forward: { request: (...args) => workspace!.plugins.forward.request(...args), upgrade: (...args) => workspace!.plugins.forward.upgrade(...args) },
  root: () => workspace?.root ?? null, inside: async path => await workspace?.inside(path) ?? false, settle: settleDesk,
  receive: (dir, name, req) => workspace!.receive(dir, name, req, Number(req.headers['content-length'])),
  conversation: id => workspace?.agents.state(id),
  knows: path => workspace?.knows(path) ?? false,
  opened: entry => toWindows('project:changed', entry),
  // A phone in use keeps the computer from falling asleep under it.
  awake: on => {
    if (on && awake === undefined) awake = powerSaveBlocker.start('prevent-app-suspension')
    else if (!on && awake !== undefined) { powerSaveBlocker.stop(awake); awake = undefined }
  },
})

// 页面来自 file:// 或 dev server，对 cfb:// 属于跨源；只读、且只给根目录内的文件，放开即可
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length' }
/** A page's address is used once. What the browser kept under it would only pile up. */
const forgetPage = (token: string) => void setTimeout(() => void session.defaultSession.clearStorageData({ origin: 'cfb://plugin-' + token }).catch(() => {}), 2000)
async function serveFile(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const page = /^plugin-([a-f0-9]+)$/.exec(url.host)?.[1]
  const res = await (page ? workspace!.serve(req, 'plugin', page + url.pathname) : workspace!.serve(req, url.host, url.pathname.slice(1)))
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v)
  return res
}

import { MediaSettingsStore } from './media/settings'
import { offered, offersFrom } from './plugins/offered'
import { bohu } from './agents/bohuAccount'
import { createProvider, useAccountForMedia } from './media/provider'
import { FileVault } from './vault'
import { loadMediaConfig } from './media/credentials'
import { createMediaService } from './media/bootstrap'

function registerNative(workspace: Workspace) {
  ipcMain.handle('fs:pickRoot', async event => {
    const picked = await dialog.showOpenDialog(mainWindow(event), { properties: ['openDirectory', 'createDirectory'], title: '选择项目文件夹', buttonLabel: '用作项目目录' })
    if (!picked.canceled && picked.filePaths[0]) await phone.settle()
    const entry = picked.canceled || !picked.filePaths[0] ? null : await workspace.openRoot(await fs.realpath(picked.filePaths[0]))
    if (entry) phone.broadcast('project:changed', entry)
    return entry
  })
  ipcMain.handle('plugins:pickPlace', async event => {
    const picked = await dialog.showOpenDialog(mainWindow(event), { properties: ['openDirectory', 'createDirectory'], title: '选择文件夹', buttonLabel: '选择' })
    return picked.canceled ? null : picked.filePaths[0] ?? null
  })
  // One window of the system asks for both the name and the place.
  ipcMain.handle('projects:create', async (event, key: string, chosen?: { name: string; content: string }) => {
    const { projects } = workspace, title = key ? projects.kind(key).title : '项目', content = chosen ? String(chosen.content) : undefined
    const picked = await dialog.showSaveDialog(mainWindow(event), { title: '新建' + title, defaultPath: join(await projects.place(), chosen && projects.named(chosen.name) || '未命名'), nameFieldLabel: '项目名称：', buttonLabel: '新建', properties: ['createDirectory', 'dontAddToRecent'] })
    return picked.canceled || !picked.filePath ? null : projects.create(dirname(picked.filePath), basename(picked.filePath), key, content)
  })
  ipcMain.handle('projects:adopt', async (event, key: string) => {
    const { projects } = workspace, { title, files } = projects.kind(key), extensions = files.flatMap(pattern => /^\*\.([^*?.]+)$/.exec(pattern)?.[1] ?? [])
    const picked = await dialog.showOpenDialog(mainWindow(event), { properties: ['openFile'], title: '打开' + title, buttonLabel: '打开', defaultPath: await projects.place(), filters: [{ name: title, extensions }] })
    return picked.canceled || !picked.filePaths[0] ? null : projects.adopt(picked.filePaths[0], key)
  })
  ipcMain.handle('sample:open', (event, locale: unknown) => { mainWindow(event); return sampleProject(join(__dirname, '../sample'), app.getPath('home'), locale) })
  ipcMain.handle('skills:pick', async event => {
    const picked = await dialog.showOpenDialog(mainWindow(event), { properties: ['openDirectory'], title: '选择技能文件夹', buttonLabel: '导入' })
    return picked.canceled || !picked.filePaths[0] ? null : workspace.skills.take(await fs.realpath(picked.filePaths[0]))
  })
  ipcMain.handle('skills:reveal', (event, id: string) => { mainWindow(event); shell.showItemInFolder(join(workspace.skills.dir(String(id)), 'SKILL.md')) })
  registry.handle('clip:write', (_, text: string) => clipboard.writeText(String(text)))
  registry.handle('fs:reveal', (_, path: string) => { if (workspace.inRoot(path)) shell.showItemInFolder(path) })
  registry.handle('fs:open', (_, path: string) => { if (workspace.inRoot(path)) return shell.openPath(path) })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 640, minHeight: 480,
    backgroundColor: '#f5f6f8',
    title: PRODUCT_NAME,
    icon: appIcon,
    ...frameOptions(),
    webPreferences: {
      additionalArguments: frameArguments(),
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  workbench = win
  win.once('closed', () => { if (workbench === win) workbench = undefined })
  attachUpdates?.(win)
  diagnostics?.window(win)
  usage?.window(win)
  attachWindowFrame(win)
  attachWindowResize(win)
  const task = browserTask = attachBrowser(win, () => workspace?.root ?? null)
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
    } else if (ready && !shuttingDown) {
      createWindow()
    }
  })
  // Without a menu of its own Electron adds an English File/Edit/View/Window bar to every window on
  // Windows and Linux. The app works without one there; macOS keeps it in the system menu bar.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  void app.whenReady().then(startWorkspace)
}

let ready = false
async function startWorkspace() {
  // Windows: an update left over from last time installs first; the installer opens the app again.
  if (installOnStart(release)) return
  app.dock?.setIcon(appIcon)
  const userData = app.getPath('userData')
  // The browser edition uses the same sessions and media jobs. Only one of them may write.
  const claim = await claimWorkspace(userData, { kind: 'electron' })
  if ('holder' in claim) {
    dialog.showErrorBox('浏览器版正在使用', '请先在终端停止 npm run web，再打开客户端。' + (claim.holder.url ? '\n' + claim.holder.url : ''))
    app.exit(0)
    return
  }
  diagnostics = startDiagnostics(mainWindow)
  usage = startUsageReports(mainWindow, version)
  const config = await loadMediaConfig(userData)
  // The app's own key instead of the Keychain, which asks unsigned builds for the Mac password.
  const vault = new FileVault(userData, safeStorage)
  const keys = new MediaSettingsStore(userData, config.credentials, vault)
  await bohu.configure(userData, vault, broadcast, (url) => shell.openExternal(url))
  bohu.register(registry)
  // Codex for people who have none: installed on request into the app's own folder.
  configureRuntime(runtimeRoot(userData))
  const runtime = new Runtime(broadcast, { system: tool => tool === 'ffmpeg' ? systemBinary('ffmpeg') : undefined })
  runtime.register(registry)
  // Installed tools follow the signed manifest on the CDN, independent of the app's own releases.
  runtime.schedule()
  // Without a service or keys of its own, generation is paid with the account's media credits.
  useAccountForMedia(() => bohu.deviceToken())
  /** Set by electron-vite. On a Mac the launcher for development counts as packaged. A test that starts the build itself is neither and reaches no server. */
  const dev = !!process.env.NODE_ENV_ELECTRON_VITE, online = app.isPackaged || dev
  const host = workspace = new Workspace({
    userData, registry, broadcast, documents: app.getPath('documents'), assets: 'cfb://', thumbnail, shrink: shrinkPicture,
    plugins: { version, owner: () => phone.owner() || userInfo().username, key: name => vault.derive('plugin ' + name), gone: phone.gone, pages: token => 'cfb://plugin-' + token + '/', origins: token => 'cfb://plugin-' + token + '/', forget: forgetPage, 
      // Run from the sources it is the same as installed, except that our plugins can be the ones in the repository. Tests name a server of their own.
      offers: process.env.BOHU_PLUGIN_OFFERS ? JSON.parse(process.env.BOHU_PLUGIN_OFFERS) : online ? offered : [],
      offersFrom: process.env.BOHU_PLUGIN_DIRECTORY ? JSON.parse(process.env.BOHU_PLUGIN_DIRECTORY) : online && !process.env.BOHU_PLUGIN_OFFERS ? offersFrom : undefined,
      ...(process.env.BOHU_LOCAL_PLUGINS && (dev || !app.isPackaged) ? { builtin: join(__dirname, '../plugins') } : { cloud: online ? { app: version, publicKey: pluginPublicKey } : process.env.BOHU_PLUGIN_CLOUD ? JSON.parse(process.env.BOHU_PLUGIN_CLOUD) : undefined }) }, clipboard: fileClipboard, account: () => bohu.deviceToken(), skillLibrary: join(__dirname, '../skills'),
    trash: path => shell.trashItem(path),
    notify: (title, body, chosen) => {
      if (!Notification.isSupported()) return
      const note = new Notification({ title, body })
      note.on('click', () => { if (workbench) { if (workbench.isMinimized()) workbench.restore(); workbench.show(); workbench.focus() } else createWindow(); chosen() })
      note.show()
    },
    openExternal: url => shell.openExternal(url),
    media: observe => createMediaService(userData, (cwd, session, fact) => { diagnostics?.generation(fact); usage?.generation(fact); observe?.(cwd, session, fact) }, { credentials: keys.credentials, protectedPaths: [...config.protectedPaths, keys.path] }),
    browser: async (...args) => {
      if (!browserTask) throw Error('请打开客户端工作区')
      return browserTask(...args)
    },
    web: async (...args) => {
      if (!browserTask) throw Error('请打开客户端工作区')
      return browserTask.web(...args)
    },
    webDone: session => browserTask?.release(session),
  })
  // Nothing else here uses these, so what pages left behind after a crash can go.
  void session.defaultSession.clearStorageData({ storages: ['filesystem', 'indexdb', 'cachestorage'] }).catch(() => {})
  protocol.handle(SCHEME, serveFile)
  const root = () => host.root
  registerHistoryIpc(host.history, root)
  await host.start()
  const { media, agents, capture } = host
  agents.subscribe(session => { diagnostics?.session(session); usage?.session(session) })
  bohu.watch(() => { media.refreshProvider(); if (bohu.signedIn()) usage?.say('sign_in', {}) })
  registry.handle('media:settings', (caller, patch?: unknown) => {
    if (patch === undefined) return { ...keys.status(), service: media.remote }
    if (media.hasActiveJobs) return keys.status('busy')
    const updated = keys.save(patch)
    if (!updated.error) {
      media.replaceProvider(createProvider(keys.credentials))
      caller.send('media:configured')
    }
    return updated
  })
  registerNative(host)
  phone.register({ handle: (channel, handler) => ipcMain.handle(channel, (event, ...args) => { mainWindow(event); return handler(callerFor(event.sender), ...args) }) })
  ipcMain.handle('project:settled', (event, id: number, reason?: string) => { mainWindow(event); settled.get(id)?.(reason) })
  registerNativeAgentIpc(registry, agents, root)
  registerRecordingIpc(capture, root, (id, cwd) => host.ownsSession(id, cwd), () => host.recordingStopped())
  attachUpdates = registerUpdates(release, () => shuttingDown || host.busy, () => usage?.say('error', { area: 'update' }))
  ready = true
  createWindow()
  void phone.resume()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
}

let shuttingDown = false
// Ended by a signal, macOS closes the windows and would leave the process behind.
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || shuttingDown) app.quit() })
app.on('before-quit', event => {
  workspace?.closeWatchers()
  if (!shuttingDown && ready) {
    event.preventDefault(); shuttingDown = true
    void phone.stop().then(() => workspace!.dispose()).finally(() => {
      app.quit()
      // Everything is put away. A window that does not answer any more must not keep the client alive.
      setTimeout(() => { for (const win of BrowserWindow.getAllWindows()) win.destroy(); app.quit() }, 3000).unref()
    })
  }
})
