import { app, BrowserWindow, dialog, ipcMain, Menu, MenuItem, shell, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { UpdateAction, UpdateState } from '@core/updates'
import { indexName, installerName, newer, origin, sha256, verified } from './protocol'
import type { UpdateStore } from './store'
import { latest, site, windowsDownload, windowsPreferences } from './windows'
import { remoteChangelog } from './changelog'
import { releasePublicKey } from './releaseKey'
import { runInstaller, verifyWindowsRelease, windowsMirror, windowsOrigin, windowsUpdater, type WindowsUpdater } from './windowsInstaller'

import { downloadMeter } from './meter'
import { startChecks } from './schedule'

const cleared = { progress: undefined, received: undefined, total: undefined, speed: undefined }

async function download(url: URL, limit: number, progress?: (received: number, total: number) => void) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(progress ? 120_000 : 15_000),
    redirect: 'error', cache: 'no-store', credentials: 'omit',
  })
  if (!response.ok || !response.body) throw Error('Update unavailable')
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) { await reader.cancel(); throw Error('Update too large') }
    chunks.push(Buffer.from(value))
    progress?.(size, limit)
  }
  return Buffer.concat(chunks)
}

// An installed Windows app (no EE store) downloads the signed full installer and runs it silently.
const installedOnWindows = (store?: UpdateStore) => !store && app.isPackaged && process.platform === 'win32'
let selfUpdater: WindowsUpdater | undefined
const windowsSelf = () => selfUpdater ??=
  windowsUpdater(join(app.getPath('userData'), 'updates', 'windows'), releasePublicKey, app.getVersion())

/**
 * Windows: an update that was downloaded but not installed when the app last quit (it was ended, or the
 * install did not finish) is installed now, before the workspace opens, and the app starts again after it.
 * True when the app is quitting for it.
 */
export function installOnStart(store: UpdateStore | undefined) {
  if (!installedOnWindows(store)) return false
  try {
    const file = windowsSelf().take(false)
    if (!file) return false
    runInstaller(file, true)
    app.quit()
    return true
  } catch (error) {
    console.warn('[update]', error instanceof Error ? error.message : 'install failed')
    return false
  }
}

export function registerUpdates(store: UpdateStore | undefined, busy: () => boolean, broken?: () => void) {
  const windowsApp = installedOnWindows(store) ? windowsPreferences(join(app.getPath('userData'), 'updates')) : undefined
  const self = windowsApp && windowsSelf()
  let staged: ReturnType<WindowsUpdater['staged']>
  try { staged = self?.staged() } catch { /* downloaded again on the next check */ }
  const preferences = store ?? windowsApp
  let state: UpdateState = {
    version: store?.version ?? app.getVersion(), automatic: preferences?.automatic ?? false,
    phase: !preferences ? 'development' : store?.rejected ? 'rollback' : staged ? 'ready' : 'idle',
    ...(staged && { next: staged.version, notes: staged.notes }),
  }
  // A downloaded Windows update installs when the app quits, and starts the app again when that was asked for.
  let relaunch = false
  if (self) app.on('quit', () => {
    if (state.phase !== 'ready' && state.phase !== 'installing') return
    try {
      const file = self.take(relaunch)
      if (file) runInstaller(file, relaunch)
    } catch (error) { console.warn('[update]', error instanceof Error ? error.message : 'install failed') }
  })
  const windows = new Set<WebContents>()
  let menuItem: MenuItem | undefined
  let started = false
  const send = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch }
    for (const w of windows) if (!w.isDestroyed()) w.send('updates:change', state)
    if (menuItem) menuItem.label = state.phase === 'ready' ? '重启更新至 ' + state.next + '…'
      : state.phase === 'downloading' ? '正在下载更新 ' + state.progress + '%…'
      : state.phase === 'installing' ? '正在重启更新…'
      : state.phase === 'checking' ? '正在检查更新…' : '检查更新…'
  }
  /** Opens the update window with its notes. False when no window can show it. */
  const show = () => {
    const open = [...windows].filter(w => !w.isDestroyed())
    for (const w of open) w.send('updates:show', state)
    return open.length > 0
  }
  async function restart(ask = true) {
    if (state.phase !== 'ready') return
    const detail = '有任务正在运行，请在任务结束后重启。也可以等到下次打开应用时更新。'
    if (busy()) { await dialog.showMessageBox({ message: '稍后安装更新', detail }); return }
    if (ask) {
      const choice = await dialog.showMessageBox({
        message: '重启唐伯虎并更新至 ' + state.next + '？', detail: self ? '请先保存正在编辑的文件。安装时会显示进度，装好后自动重新打开。' : '请先保存正在编辑的文件。',
        buttons: ['重启更新', '稍后'], cancelId: 1, defaultId: 1,
      })
      if (choice.response !== 0) return
      if (busy()) { await dialog.showMessageBox({ message: '稍后安装更新', detail }); return }
    }
    // On Windows the installer runs once the app has quit and starts it again.
    if (self) relaunch = true
    else app.relaunch()
    // Say what is about to happen before the window goes away.
    send({ phase: 'installing' })
    setTimeout(() => app.quit(), self ? 1500 : 400)
    // Still here: something kept the app open, so offer the update again.
    setTimeout(() => { if (state.phase === 'installing') { relaunch = false; send({ phase: 'ready' }) } }, 20_000).unref()
  }
  /** Reports a download as it runs, and always stops reporting when it ends. */
  async function metered<T>(work: (progress: (received: number, total: number) => void) => Promise<T>) {
    const meter = downloadMeter(send)
    try { return await work(meter.add) } finally { meter.stop() }
  }
  /** Fills in every skipped version's notes in the background; the update never waits on it. */
  const describe = (next: string, notes?: string) => {
    void remoteChangelog(state.version, next, notes).then(changelog => {
      if (changelog?.length && state.next === next) send({ changelog })
    })
  }
  async function check(manual: boolean, began?: () => void) {
    if (!preferences || ['checking', 'downloading', 'ready', 'installing'].includes(state.phase)) return
    if (!manual && !state.automatic) return
    send({ phase: 'checking', checkedAt: Date.now(), next: undefined, notes: undefined, changelog: undefined, ...cleared })
    const minute = Math.floor(Date.now() / 60_000)
    try {
      if (!store) {
        const bytes = await download(new URL('windows-release.json?t=' + minute, site), 32 * 1024)
        const value = JSON.parse(bytes.toString('utf8'))
        const found = latest(value, state.version)
        if (!found) return send({ phase: 'current' })
        describe(found.version, found.notes)
        // A release published before releases were signed still sends people to the download page.
        if (!self || !('signature' in value)) return send({ phase: 'full', next: found.version, notes: found.notes })
        const release = verifyWindowsRelease(value, releasePublicKey)
        send({ phase: 'downloading', next: release.version, notes: release.notes, ...cleared, progress: 0, total: release.size })
        began?.()
        await metered(onProgress => self.download(release, { sources: [windowsOrigin, windowsMirror], onProgress }))
        return send({ phase: 'ready', progress: 100 })
      }
      const bytes = await download(new URL(indexName + '?t=' + minute, origin), 32 * 1024)
      const m = verified(JSON.parse(bytes.toString('utf8')), store.publicKey)
      if (!newer(m.version, state.version)) return send({ phase: 'current' })
      if (m.version === store.rejected) return send({ phase: 'rollback', next: m.version })
      if (m.force || m.runtime !== store.runtime) { send({ phase: 'full', next: m.version, notes: m.notes }); return describe(m.version, m.notes) }
      send({ phase: 'downloading', next: m.version, notes: m.notes, ...cleared, progress: 0, total: m.size })
      began?.()
      describe(m.version, m.notes)
      const zip = await metered(progress => download(new URL(m.file, origin), m.size, progress))
      if (zip.length !== m.size || sha256(zip) !== m.sha256) throw Error('Update checksum mismatch')
      const dir = await fs.mkdtemp(join(app.getPath('temp'), 'bohu-update-'))
      try {
        const file = join(dir, 'verified.zip')
        await fs.writeFile(file, zip, { mode: 0o600 })
        // Read the one signed payload to stdout, never extract paths supplied by an archive.
        const { stdout } = await promisify(execFile)('/usr/bin/unzip', ['-p', file, 'app.asar'], {
          encoding: 'buffer', maxBuffer: m.asarSize + 1, timeout: 30_000,
        })
        store.stage(m, stdout)
      } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}) }
      send({ phase: 'ready', progress: 100 })
    } catch (error) {
      console.warn('[update]', error instanceof Error ? error.message : 'check failed')
      // Only looking for an update fails whenever there is no network.
      if (state.phase === 'downloading') broken?.()
      send({ phase: 'failed', ...cleared })
    }
  }
  const installer = () => {
    if ((state.phase === 'full' || state.phase === 'rollback') && state.next)
      return shell.openExternal(store ? origin + installerName(state.next) : windowsDownload)
  }
  async function fromMenu() {
    if (state.phase === 'ready' && show()) return
    if (state.phase === 'ready') return restart()
    if (state.phase === 'downloading') return void show()
    if (state.phase === 'checking' || state.phase === 'installing') return
    // The download shows its own progress, and the same window carries on from there.
    let shown = false
    await check(true, () => { shown = show() })
    const result: UpdateState = { ...state }
    if (shown) return
    if ((result.phase === 'ready' || result.phase === 'full') && show()) return
    if (result.phase === 'ready') return restart()
    const full = result.phase === 'full' || result.phase === 'rollback'
    const message = full ? '请下载安装包更新至 ' + result.next : result.phase === 'current'
      ? '唐伯虎 ' + result.version + ' 已是最新版本' : '暂时无法更新，请稍后重试'
    const choice = await dialog.showMessageBox({ message, buttons: full ? ['下载安装包', '稍后'] : ['好'] })
    if (full && choice.response === 0) await installer()
  }
  ipcMain.handle('updates:action', async (event, action?: UpdateAction) => {
    if (!windows.has(event.sender) || event.senderFrame !== event.sender.mainFrame ||
        (preferences && !event.sender.getURL().startsWith('file://')))
      throw Error('Invalid update sender')
    if (!preferences) return state
    if (action === 'check') await check(true)
    if (action === 'restart' || action === 'relaunch') await restart(action === 'restart')
    if (action === 'installer') await installer()
    if (action === 'enable' || action === 'disable') {
      preferences.setAutomatic(action === 'enable')
      send({ automatic: preferences.automatic })
      if (preferences.automatic) void check(false)
    }
    return state
  })
  ipcMain.on('updates:mounted', event => {
    if (started || !preferences || !windows.has(event.sender) || event.senderFrame !== event.sender.mainFrame ||
        !event.sender.getURL().startsWith('file://')) return
    started = true
    if (store) {
      try { store.ready() } catch { send({ phase: 'failed' }) }
      app.setAboutPanelOptions({ applicationVersion: state.version, version: state.version })
      const menu = Menu.getApplicationMenu()
      const appMenu = menu?.items[0]?.submenu
      if (menu && appMenu) {
        menuItem = new MenuItem({ label: '检查更新…', click: () => void fromMenu() })
        appMenu.insert(1, menuItem)
        Menu.setApplicationMenu(menu)
      }
    }
    if (state.phase === 'ready' && staged) describe(staged.version, staged.notes)
    startChecks(() => void check(false))
  })
  return (win: BrowserWindow) => {
    const web = win.webContents
    windows.add(web)
    web.once('destroyed', () => windows.delete(web))
  }
}
