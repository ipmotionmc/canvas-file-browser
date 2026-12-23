import { observe, type WebTask } from './web/navigation'
import { OriginalCollector } from './ipvise/originals'
import { ipviseProject, type IpScope } from '@core/ipviseRoute'
import { exportPage } from './ipvise/browser'
import { join } from 'node:path'
import { Capture } from './douyin/capture'
import { navigateDouyin } from './douyin/navigation'
import { SiteDownload } from './douyin/download'
import type { BrowserTask, BrowserRequest } from './douyin/agent'
import { douyinAddress, targetPage, type CaptureProgress } from '@core/douyin'
import { realpath } from 'node:fs/promises'
import { pathWithin } from './pathWithin'
import { WebContentsView, session, type BrowserWindow } from 'electron'
import { webAddress, type BrowserAction, type BrowserState } from '@core/browser'
import { BROWSER_PARTITION, plainUserAgent } from './browserIdentity'

/** A single remote tab per window. Only the shell's own main frame can drive it. */
export function attachBrowser(win: BrowserWindow, root: () => string | null): BrowserTask & { web: WebTask } {
  let view: WebContentsView | null = null
  const shell = win.webContents
  const close = () => {
    if (!view) return
    opening?.abort()
    capture.stop()
    latest = undefined
    const previous = view
    view = null
    if (!win.isDestroyed()) win.contentView.removeChildView(previous)
    if (!previous.webContents.isDestroyed()) previous.webContents.close({ waitForBeforeUnload: false })
  }
  win.on('closed', close)
  shell.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) close()
  })
  shell.on('render-process-gone', close)
  const isolated = session.fromPartition(BROWSER_PARTITION)
  isolated.setUserAgent(plainUserAgent(isolated.getUserAgent()))
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  let latest: CaptureProgress | undefined
  let notifyState: (() => void) | undefined
  const originals = new OriginalCollector()
  // Every window's tab shares the session, so each window answers only its own tab's downloads.
  const downloads = new SiteDownload(isolated, (item, from) => originals.accept?.(item, from) ?? false,
    (from) => !!view && from === view.webContents)
  win.on('closed', () => downloads.detach())
  const capture = new Capture(root, downloads, (progress) => {
    if (!view || shell.isDestroyed()) return
    latest = progress
    shell.send('browser:progress', progress)
  })
  const create = () => {
    const tab = new WebContentsView({
      webPreferences: {
        session: isolated,
        preload: join(__dirname, '../preload/browser.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        safeDialogs: true,
        navigateOnDragDrop: false,
      },
    })
    view = tab
    const page = tab.webContents
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-navigate', (event) => {
      if (!webAddress(event.url)) event.preventDefault()
    })
    page.on('will-redirect', (event) => {
      if (event.isMainFrame && !webAddress(event.url)) event.preventDefault()
    })
    let error = ''
    const notify = () => {
      if (view !== tab || shell.isDestroyed() || page.isDestroyed()) return
      const state: BrowserState = {
        url: page.getURL(),
        title: page.getTitle(),
        loading: page.isLoading(),
        error,
        back: page.navigationHistory.canGoBack(),
        forward: page.navigationHistory.canGoForward(),
      }
      shell.send('browser:state', state)
    }
    notifyState = notify
    page.on('did-start-loading', () => {
      error = ''
      notify()
    })
    page.on('did-stop-loading', notify)
    page.on('did-navigate', notify)
    page.on('did-navigate-in-page', notify)
    page.on('page-title-updated', notify)
    page.on('did-fail-load', (_e, code, description, _url, main) => {
      if (main && code !== -3) {
        error = description
        notify()
      }
    })
    tab.setVisible(false)
    win.contentView.addChildView(tab)
    return tab
  }
  let opening: AbortController | undefined
  const run: BrowserTask = async (req, cwd, agentSignal, report) => {
    if (opening || capture.busy) throw Error('浏览器任务进行中')
    opening = new AbortController()
    const signal = AbortSignal.any([agentSignal, opening.signal])
    try {
      const current = root()
      if (!current || !pathWithin(await realpath(current), await realpath(cwd)) || root() !== current)
        throw Error('请先打开会话对应的项目')
      signal.throwIfAborted()
      const url = req.url ? douyinAddress(req.url) : null
      if (req.url && !url) throw Error('无效的抖音链接')
      if (!view && !url) throw Error('请提供作品或博主的分享链接')
      const page = (view ?? create()).webContents
      shell.send('browser:focus')
      if (
        url &&
        (req.kind === 'open' ||
          !targetPage(url.href) ||
          targetPage(page.getURL())?.url !== targetPage(url.href)?.url)
      ) {
        latest = req.kind === 'open' ? undefined : { ...req, busy: true, message: '正在打开抖音…' }
        if (latest) {
          shell.send('browser:progress', latest)
          report?.(latest.message)
        }
        await navigateDouyin(page, url.href, signal)
      }
      signal.throwIfAborted()
      if (page.isDestroyed() || view?.webContents !== page || root() !== current)
        throw Error('项目或网页已切换')
      if (!douyinAddress(page.getURL())) throw Error('请在内置浏览器打开抖音')
      if (url && targetPage(url.href) && targetPage(page.getURL())?.url !== targetPage(url.href)?.url)
        throw Error('作品或主页已切换，请确认链接后重试')
      if (req.kind === 'open')
        return { opened: targetPage(page.getURL())?.url ?? '抖音网页，需登录时请在官方页面扫码' }
      return await capture.run(page, { ...req, url: page.getURL() }, cwd, signal, report)
    } finally {
      opening = undefined
    }
  }
  const invoke: BrowserTask = async (...args) => {
    try {
      return await run(...args)
    } catch (e) {
      if (
        !opening &&
        !shell.isDestroyed() &&
        view &&
        args[0].kind !== 'open' &&
        latest?.message !== (e as Error).message
      ) {
        latest = {
          ...args[0],
          message: e instanceof Error ? e.message : '执行失败',
          busy: false,
          error: true,
        }
        shell.send('browser:progress', latest)
      }
      throw e
    }
  }
  shell.ipc.handle('ipvise:export', async (event, project: string, scope: IpScope, collect: boolean) => {
    if (event.senderFrame !== shell.mainFrame || !view || !project ||
      ipviseProject(view.webContents.getURL()) !== project || !['loaded', 'copied'].includes(scope))
      throw Error('请打开 IPvise 项目')
    if (opening || capture.busy) throw Error('浏览器任务进行中')
    const controller = opening = new AbortController()
    const page = view.webContents
    const cancel = (event: Electron.WebContentsDidStartNavigationEventParams) => {
      if (event.isMainFrame && (!event.isSameDocument || ipviseProject(event.url) !== project)) controller.abort()
    }
    page.on('did-start-navigation', cancel)
    try {
      return await exportPage(win, page, project, scope, controller.signal, collect === true ? originals : undefined)
    } catch (error) {
      if (controller.signal.aborted) return null
      throw error
    } finally {
      controller.abort()
      page.off('did-start-navigation', cancel)
      opening = undefined
    }
  })
  shell.ipc.handle('browser:run', async (event, req: BrowserRequest) => {
    if (
      event.senderFrame !== shell.mainFrame ||
      !root() ||
      !req ||
      !['open', 'comments', 'works', 'download', 'research'].includes(req.kind)
    )
      throw Error('请选择有效的项目和技能')
    return invoke(req, root()!, new AbortController().signal)
  })
  shell.ipc.on('browser:action', (event, action: BrowserAction) => {
    if (event.senderFrame !== shell.mainFrame || !action) return
    if (action.type === 'ready') {
      if (view) notifyState?.()
      if (latest) shell.send('browser:progress', latest)
      return
    }
    if (action.type === 'stop') return opening?.abort()
    if (action.type === 'close') return close()
    if (action.type === 'hide') {
      view?.setVisible(false)
      view?.webContents.setAudioMuted(true)
      return
    }
    const tab = view ?? create(),
      page = tab.webContents
    switch (action.type) {
      case 'show': {
        const { width, height } = win.getContentBounds()
        const x = Math.max(0, Math.round(action.x)),
          y = Math.max(0, Math.round(action.y))
        const w = Math.min(width - x, Math.round(action.width)),
          h = Math.min(height - y, Math.round(action.height))
        if (!(w > 0 && h > 0)) return tab.setVisible(false)
        tab.setBounds({ x, y, width: w, height: h })
        tab.setVisible(true)
        page.setAudioMuted(false)
        break
      }
      case 'navigate': {
        const url = webAddress(action.url)
        if (url)
          void page.loadURL(url).catch(() => {
            /* did-fail-load presents the error. */
          })
        break
      }
      case 'back':
        if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack()
        break
      case 'forward':
        if (page.navigationHistory.canGoForward()) page.navigationHistory.goForward()
        break
      case 'reload':
        page.reload()
        break
    }
  })
  const web: WebTask = async (target, direction, cwd, agentSignal, expected) => {
    if (opening || capture.busy) throw Error('浏览器任务进行中')
    if (target && !webAddress(target)) throw Error('无效的网页链接')
    if (!view && !target) throw Error('请先打开网页')
    opening = new AbortController()
    const signal = AbortSignal.any([agentSignal, opening.signal])
    try {
      const current = root()
      if (!current || !pathWithin(await realpath(current), await realpath(cwd)) || root() !== current)
        throw Error('请先打开会话对应的项目')
      signal.throwIfAborted()
      const page = (view ?? create()).webContents
      latest = undefined
      shell.send('browser:focus')
      const result = await observe(page, target, direction, signal, expected)
      signal.throwIfAborted()
      if (page.isDestroyed() || view?.webContents !== page || root() !== current)
        throw Error('项目或网页已切换')
      return result
    } finally { opening = undefined }
  }
  return Object.assign(invoke, { web })
}
