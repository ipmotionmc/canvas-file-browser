import { app, BrowserWindow, dialog, ipcMain, Menu, MenuItem, shell, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { UpdateAction, UpdateState } from '@core/updates'
import { indexName, installerName, newer, origin, sha256, verified } from './protocol'
import type { UpdateStore } from './store'

import { startChecks } from './schedule'

async function download(file: string, limit: number, progress?: (percent: number) => void) {
  const response = await fetch(new URL(file, origin), {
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
    progress?.(Math.floor(100 * size / limit))
  }
  return Buffer.concat(chunks)
}

export function registerUpdates(store: UpdateStore | undefined, busy: () => boolean) {
  let state: UpdateState = {
    version: store?.version ?? app.getVersion(), automatic: store?.automatic ?? false,
    phase: !store ? 'development' : store.rejected ? 'rollback' : 'idle',
  }
  const windows = new Set<WebContents>()
  let menuItem: MenuItem | undefined
  let started = false
  const send = (patch: Partial<UpdateState>) => {
    state = { ...state, ...patch }
    for (const w of windows) if (!w.isDestroyed()) w.send('updates:change', state)
    if (menuItem) menuItem.label = state.phase === 'ready' ? '重启更新至 ' + state.next + '…'
      : state.phase === 'downloading' ? '正在下载更新 ' + state.progress + '%'
      : state.phase === 'checking' ? '正在检查更新…' : '检查更新…'
  }
  async function restart() {
    if (state.phase !== 'ready') return
    const detail = '有任务正在运行，请在任务结束后重启。也可以等到下次打开应用时更新。'
    if (busy()) { await dialog.showMessageBox({ message: '稍后安装更新', detail }); return }
    const choice = await dialog.showMessageBox({
      message: '重启唐伯虎并更新至 ' + state.next + '？', detail: '请先保存正在编辑的文件。',
      buttons: ['重启更新', '稍后'], cancelId: 1, defaultId: 1,
    })
    if (choice.response !== 0) return
    if (busy()) { await dialog.showMessageBox({ message: '稍后安装更新', detail }); return }
    app.relaunch()
    app.quit()
  }
  async function check(manual: boolean) {
    if (!store || ['checking', 'downloading', 'ready'].includes(state.phase)) return
    if (!manual && !state.automatic) return
    send({ phase: 'checking', checkedAt: Date.now(), next: undefined, progress: undefined })
    try {
      const bytes = await download(indexName + '?t=' + Math.floor(Date.now() / 60_000), 32 * 1024)
      const m = verified(JSON.parse(bytes.toString('utf8')), store.publicKey)
      if (!newer(m.version, state.version)) return send({ phase: 'current' })
      if (m.version === store.rejected) return send({ phase: 'rollback', next: m.version })
      if (m.force || m.runtime !== store.runtime) return send({ phase: 'full', next: m.version })
      send({ phase: 'downloading', next: m.version, progress: 0 })
      const zip = await download(m.file, m.size, progress => {
        if (state.progress !== progress) send({ progress })
      })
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
      send({ phase: 'failed', progress: undefined })
    }
  }
  const installer = () => {
    if ((state.phase === 'full' || state.phase === 'rollback') && state.next)
      return shell.openExternal(origin + installerName(state.next))
  }
  async function fromMenu() {
    if (state.phase === 'ready') return restart()
    if (state.phase === 'downloading' || state.phase === 'checking') return
    await check(true)
    const result: UpdateState = { ...state }
    if (result.phase === 'ready') return restart()
    const full = result.phase === 'full' || result.phase === 'rollback'
    const message = full ? '请下载安装包更新至 ' + result.next : result.phase === 'current'
      ? '唐伯虎 ' + result.version + ' 已是最新版本' : '暂时无法更新，请稍后重试'
    const choice = await dialog.showMessageBox({ message, buttons: full ? ['下载安装包', '稍后'] : ['好'] })
    if (full && choice.response === 0) await installer()
  }
  ipcMain.handle('updates:action', async (event, action?: UpdateAction) => {
    if (!windows.has(event.sender) || event.senderFrame !== event.sender.mainFrame ||
        (store && !event.sender.getURL().startsWith('file://')))
      throw Error('Invalid update sender')
    if (!store) return state
    if (action === 'check') await check(true)
    if (action === 'restart') await restart()
    if (action === 'installer') await installer()
    if (action === 'enable' || action === 'disable') {
      store.setAutomatic(action === 'enable')
      send({ automatic: store.automatic })
      if (store.automatic) void check(false)
    }
    return state
  })
  ipcMain.on('updates:mounted', event => {
    if (started || !store || !windows.has(event.sender) || event.senderFrame !== event.sender.mainFrame ||
        !event.sender.getURL().startsWith('file://')) return
    started = true
    try { store.ready() } catch { send({ phase: 'failed' }) }
    app.setAboutPanelOptions({ applicationVersion: state.version, version: state.version })
    const menu = Menu.getApplicationMenu()
    const appMenu = menu?.items[0]?.submenu
    if (menu && appMenu) {
      menuItem = new MenuItem({ label: '检查更新…', click: () => void fromMenu() })
      appMenu.insert(1, menuItem)
      Menu.setApplicationMenu(menu)
    }
    startChecks(() => void check(false))
  })
  return (win: BrowserWindow) => {
    const web = win.webContents
    windows.add(web)
    web.once('destroyed', () => windows.delete(web))
  }
}
