import { webBrowser, type Tab, type Viewport, type WebTask } from './web/browse'
import { PageControl } from './web/control'
import { PageDownloads } from './web/downloads'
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
import { WebContentsView, session, type BrowserWindow, type WebContentsViewConstructorOptions } from 'electron'
import { PRODUCT_NAME } from '@core/brand'
import { hexColor } from '@core/skins'
import { leavesPlugin, pluginAddress, webAddress, type BrowserAction, type BrowserState, type PointerLook } from '@core/browser'
import { bounded } from './browserTimeout'
import { BROWSER_PARTITION, plainUserAgent } from './browserIdentity'

interface BrowserTab extends Tab {
  view: WebContentsView
  owner?: object
  viewport?: Viewport
}
const AGENT_IDLE = 90_000
const MOST_TABS = 30

/** The remote tabs of one window. Only the shell's own main frame can drive them. */
export function attachBrowser(win: BrowserWindow, root: () => string | null): BrowserTask & { web: WebTask; release: (session: object) => void } {
  const tabs: BrowserTab[] = []
  let active: BrowserTab | undefined
  // The site tools work on the tab in front.
  let view: WebContentsView | null = null
  let area: { x: number; y: number; width: number; height: number } | undefined
  let nextTab = 1
  let look: PointerLook = { name: PRODUCT_NAME, color: '#16836b' }
  const shell = win.webContents
  const remove = (tab: BrowserTab) => {
    const index = tabs.indexOf(tab)
    if (index < 0) return
    if (tab === active) {
      opening?.abort()
      capture.stop()
      latest = undefined
    }
    tabs.splice(index, 1)
    if (tab === active) activate(tabs[Math.min(index, tabs.length - 1)])
    if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
    if (!tab.page.isDestroyed()) tab.page.close({ waitForBeforeUnload: false })
    notify()
  }
  const close = () => {
    opening?.abort()
    capture.stop()
    latest = undefined
    // Leave nothing to show in between.
    for (const tab of tabs.splice(0)) {
      if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
      if (!tab.page.isDestroyed()) tab.page.close({ waitForBeforeUnload: false })
    }
    active = undefined
    view = null
    area = undefined
    downloads.stop()
  }
  win.on('closed', close)
  shell.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) close()
  })
  shell.on('render-process-gone', close)
  const isolated = session.fromPartition(BROWSER_PARTITION)
  isolated.setUserAgent(plainUserAgent(isolated.getUserAgent()))
  // Copy buttons work. Everything else a site can ask for stays off.
  isolated.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write')
  isolated.setPermissionRequestHandler((_contents, permission, answer) => answer(permission === 'clipboard-sanitized-write'))
  let latest: CaptureProgress | undefined
  const originals = new OriginalCollector()
  const downloads = new PageDownloads(root, () => notify())
  // Every window's tabs share the session, so each window answers only its own tabs' downloads.
  const siteDownloads = new SiteDownload(isolated, (item, from) => originals.accept?.(item, from) || downloads.accept(item, from),
    (from) => tabs.some(tab => tab.page === from))
  win.on('closed', () => siteDownloads.detach())
  const capture = new Capture(root, siteDownloads, (progress) => {
    if (!view || shell.isDestroyed()) return
    latest = progress
    shell.send('browser:progress', progress)
  })
  let taken: AbortSignal | true | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  const notify = () => {
    if (shell.isDestroyed()) return
    const page = active?.page
    const state: BrowserState = {
      url: page?.getURL() ?? '',
      title: page?.getTitle() ?? '',
      loading: page?.isLoading() ?? false,
      error: active?.error ?? '',
      back: page?.navigationHistory.canGoBack() ?? false,
      forward: page?.navigationHistory.canGoForward() ?? false,
      active: active?.id ?? null,
      tabs: tabs.map(tab => ({ id: tab.id, title: tab.page.getTitle(), url: tab.page.getURL(), loading: tab.page.isLoading(), agent: tab.control.active || undefined })),
      downloads: downloads.state,
      control: taken ? 'user' : tabs.some(tab => tab.control.active) ? 'agent' : null,
    }
    shell.send('browser:state', state)
  }
  /** Put the active tab in the panel and every other one out of sight, where it keeps working. */
  const layout = () => {
    for (const tab of tabs) {
      const seen = tab === active && !!area
      if (seen) tab.view.setBounds(area!)
      tab.view.setVisible(seen)
      tab.page.setAudioMuted(!seen)
      void tab.resize(tab.viewport).catch(() => {})
    }
  }
  const activate = (tab: BrowserTab | undefined) => {
    if (tab) tab.background = false
    if (tab !== active) latest = undefined
    active = tab
    view = tab?.view ?? null
    layout()
    notify()
  }
  const create = (background = false, popup?: WebContentsViewConstructorOptions) => {
    if (tabs.length >= MOST_TABS) throw Error('打开的标签页过多，请先关闭一些')
    const tabView = new WebContentsView({
      ...popup,
      webPreferences: {
        ...popup?.webPreferences,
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
    const page = tabView.webContents
    const hidden = () => tab !== active || !area || !win.isVisible() || win.isMinimized()
    const tab: BrowserTab = {
      id: nextTab++, view: tabView, page, background, hidden, error: '', logs: [], control: new PageControl(page, hidden, () => look),
      async resize(size) {
        tab.viewport = size
        const seen = tab === active && area
        // Out of sight a tab simply has the wanted size. In the panel the page is told so and scaled to fit.
        if (!seen) tabView.setBounds({ x: 0, y: 0, ...(size ?? area ?? { width: 1280, height: 800 }) })
        if (!tab.control.active) return
        tab.control.resized = !!(seen && size)
        tab.control.drawn = seen && size ? Math.min(1, area!.width / size.width, area!.height / size.height) : 1
        if (seen && size) await tab.control.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 0, mobile: size.width < 600,
          scale: tab.control.drawn })
        else await tab.control.send('Emulation.clearDeviceMetricsOverride')
      },
    }
    tabs.push(tab)
    page.setWindowOpenHandler(({ url, disposition }) => {
      if ((url !== 'about:blank' && !webAddress(url)) || tabs.length >= MOST_TABS) return { action: 'deny' }
      return { action: 'allow', outlivesOpener: true, createWindow: options => {
        const quiet = disposition === 'background-tab' || tab.background
        const opened = create(quiet, options as WebContentsViewConstructorOptions)
        opened.owner = tab.owner
        if (!quiet) activate(opened)
        return opened.page
      } }
    })
    page.on('will-navigate', (event) => {
      if (!webAddress(event.url) || leavesPlugin(page.getURL(), event.url)) event.preventDefault()
    })
    page.on('will-redirect', (event) => {
      if (event.isMainFrame && !webAddress(event.url)) event.preventDefault()
    })
    // The agent decided to leave, so a page cannot hold it back.
    page.on('will-prevent-unload', (event) => { if (tab.control.active) event.preventDefault() })
    const log = (line: string) => { tab.logs.push(line.slice(0, 1000)); if (tab.logs.length > 300) tab.logs.shift() }
    page.on('console-message', (event) => log(`[${event.level}] ${event.message}`))
    page.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) tab.control.shotScale = 1 })
    page.on('did-start-loading', () => {
      tab.error = ''
      notify()
    })
    page.on('did-stop-loading', notify)
    page.on('did-navigate', notify)
    page.on('did-navigate-in-page', notify)
    page.on('page-title-updated', notify)
    page.on('did-fail-load', (_e, code, description, url, main) => {
      if (code === -3) return
      log(`[error] ${description} ${url}`)
      if (main) {
        tab.error = description
        notify()
      }
    })
    page.on('render-process-gone', () => { tab.error = '网页意外退出，请刷新'; notify() })
    page.once('destroyed', () => remove(tab))
    tabView.setBounds(area ?? { x: 0, y: 0, width: 1280, height: 800 })
    tabView.setVisible(false)
    win.contentView.addChildView(tabView)
    return tab
  }
  const front = () => {
    if (!active) activate(create())
    return active!.view
  }
  let opening: AbortController | undefined
  /** Any site. What is in front stays there, unless it is empty or from the same site and nobody works on it. */
  const place = (address: string) => {
    const url = webAddress(address)
    if (!url) throw Error('请提供有效的 HTTP 或 HTTPS 网址')
    const now = active && webAddress(active.page.getURL())
    if (!active || now && (active.control.active || new URL(now).host !== new URL(url).host)) activate(create())
    shell.send('browser:focus')
    return { page: active!.page, url: pluginAddress(url) }
  }
  const show = async (address: string, signal: AbortSignal) => {
    const { page, url } = place(address)
    let ready!: () => void
    const rendered = new Promise<void>((resolve) => { ready = resolve })
    page.once('dom-ready', ready)
    // did-fail-load presents an error on the page itself. Video can keep a page loading long after it is there.
    try { await bounded(Promise.race([page.loadURL(url).catch(() => {}), rendered]), signal, 60_000) } finally { if (!page.isDestroyed()) page.off('dom-ready', ready) }
    return { opened: page.isDestroyed() ? url : webAddress(page.getURL()) ?? url }
  }
  const run: BrowserTask = async (req, cwd, agentSignal, report) => {
    if (opening || capture.busy) throw Error('浏览器任务进行中')
    opening = new AbortController()
    const signal = AbortSignal.any([agentSignal, opening.signal])
    try {
      if (req.kind === 'open') return await show(req.url, signal)
      const current = root()
      if (!current || !pathWithin(await realpath(current), await realpath(cwd)) || root() !== current)
        throw Error('请先打开会话对应的项目')
      signal.throwIfAborted()
      const url = req.url ? douyinAddress(req.url) : null
      if (req.url && !url) throw Error('无效的抖音链接')
      if (!view && !url) throw Error('请提供作品或博主的分享链接')
      const page = front().webContents
      shell.send('browser:focus')
      if (
        url &&
        (!targetPage(url.href) ||
          targetPage(page.getURL())?.url !== targetPage(url.href)?.url)
      ) {
        latest = { ...req, busy: true, message: '正在打开抖音…' }
        shell.send('browser:progress', latest)
        report?.(latest.message)
        await navigateDouyin(page, url.href, signal)
      }
      signal.throwIfAborted()
      if (page.isDestroyed() || view?.webContents !== page || root() !== current)
        throw Error('项目或网页已切换')
      if (!douyinAddress(page.getURL())) throw Error('请在内置浏览器打开抖音')
      if (url && targetPage(url.href) && targetPage(page.getURL())?.url !== targetPage(url.href)?.url)
        throw Error('作品或主页已切换，请确认链接后重试')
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
    // Showing a page needs no project, unlike what is saved into one.
    if (event.senderFrame === shell.mainFrame && req?.kind === 'open') {
      if (opening || capture.busy) throw Error('浏览器任务进行中')
      const { page, url } = place(String(req.url))
      void page.loadURL(url).catch(() => { /* did-fail-load presents the error. */ })
      return { opened: url }
    }
    if (
      event.senderFrame !== shell.mainFrame ||
      !root() ||
      !req ||
      !['comments', 'works', 'download', 'research'].includes(req.kind)
    )
      throw Error('请选择有效的项目和技能')
    return invoke(req, root()!, new AbortController().signal)
  })
  /** What the page looks like now, to stand in for it while a panel is open over it. */
  shell.ipc.handle('browser:picture', async (event) => {
    if (event.senderFrame !== shell.mainFrame || !view || !area) return null
    const image = await view.webContents.capturePage()
    return image.isEmpty() ? null : 'data:image/jpeg;base64,' + image.toJPEG(88).toString('base64')
  })
  shell.ipc.on('browser:action', (event, action: BrowserAction) => {
    if (event.senderFrame !== shell.mainFrame || !action) return
    switch (action.type) {
      case 'ready':
        if (tabs.length || downloads.state.length) notify()
        if (latest) shell.send('browser:progress', latest)
        return
      case 'stop': return opening?.abort()
      case 'close': return close()
      case 'hide':
        area = undefined
        return layout()
      case 'newTab': return activate(create())
      case 'pointer':
        look = { name: String(action.name).slice(0, 24) || PRODUCT_NAME, color: hexColor(action.color) ?? look.color }
        return
      case 'selectTab': {
        const tab = tabs.find(t => t.id === action.tab)
        return tab && activate(tab)
      }
      case 'closeTab': {
        const tab = tabs.find(t => t.id === action.tab)
        return tab && remove(tab)
      }
      case 'takeOver':
        taken = working ?? true
        opening?.abort()
        return release()
      case 'handBack':
        taken = undefined
        return notify()
      case 'cancelDownload': return downloads.cancel(action.id)
      case 'dismissDownload': return downloads.dismiss(action.id)
    }
    const page = front().webContents
    switch (action.type) {
      case 'show': {
        const { width, height } = win.getContentBounds()
        const x = Math.max(0, Math.round(action.x)),
          y = Math.max(0, Math.round(action.y))
        const w = Math.min(width - x, Math.round(action.width)),
          h = Math.min(height - y, Math.round(action.height))
        area = w > 0 && h > 0 ? { x, y, width: w, height: h } : undefined
        layout()
        break
      }
      case 'navigate': {
        const url = webAddress(action.url)
        if (url)
          void page.loadURL(pluginAddress(url)).catch(() => {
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
  let working: AbortSignal | undefined
  /** Give every page back to the user, as an ordinary tab. */
  const release = () => {
    clearTimeout(idle)
    void Promise.all(tabs.map(tab => tab.control.stop().catch(() => {}))).then(notify)
  }
  const browse = webBrowser({
    tabs: () => tabs, active: () => active, downloads,
    create: (background, session) => Object.assign(create(background), { owner: session }),
    select: (tab) => {
      activate(tab as BrowserTab)
      shell.send('browser:focus')
    },
    close: (tab) => remove(tab as BrowserTab),
  })
  // Conversations share the window's browser, so their steps take turns.
  let queue: Promise<unknown> = Promise.resolve()
  const web: WebTask = (request, context) => {
    const step = async () => {
      context.signal.throwIfAborted()
      if (taken && taken !== true && taken !== context.signal) taken = undefined
      if (taken) throw Error('用户已接管浏览器。请停止操作，说明进展，等用户交还后再继续')
      if (opening || capture.busy) throw Error('浏览器正在执行采集或导出任务，请稍后再试')
      const controller = opening = new AbortController()
      clearTimeout(idle)
      working = context.signal
      try {
        const result = await browse(request, { ...context, signal: AbortSignal.any([context.signal, controller.signal]) })
        notify()
        return result
      } catch (error) {
        if (taken && !context.signal.aborted) throw Error('用户已接管浏览器。请停止操作，说明进展，等用户交还后再继续')
        throw error
      } finally {
        opening = undefined
        if (context.signal.aborted) release()
        else idle = setTimeout(release, AGENT_IDLE)
      }
    }
    const result = queue.then(step)
    queue = result.catch(() => {})
    return result
  }
  /** A turn ended. Tabs the user never saw go with it. */
  const finish = (session: object) => {
    taken = undefined
    for (const tab of tabs.filter(tab => tab.background && tab.owner === session)) remove(tab)
    if (!opening) release()
  }
  return Object.assign(invoke, { web, release: finish })
}
