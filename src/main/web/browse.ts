import { relative } from 'node:path'
import type { WebContents } from 'electron'
import { pluginAddress, webAddress } from '@core/browser'
import { bounded } from '../browserTimeout'
import type { PageControl } from './control'
import type { PageDownloads, SavedFile } from './downloads'
import { placeFile, uploadFiles } from './files'
import type { observePage } from './page'
import type { WebRequest } from './agent'

export interface Viewport { width: number; height: number }
export interface Tab {
  id: number
  page: WebContents
  control: PageControl
  /** Console lines and page errors, newest last. */
  logs: string[]
  error: string
  hidden: () => boolean
  /** Opened out of sight, and not looked at since. */
  background: boolean
  resize: (size?: Viewport) => Promise<void>
}
export interface TabHost {
  tabs: () => Tab[]
  active: () => Tab | undefined
  create: (background: boolean, session: object) => Tab
  select: (tab: Tab) => void
  close: (tab: Tab) => void
  downloads: PageDownloads
}
export interface WebContext { session: object; cwd: string; signal: AbortSignal; progress?: (text: string) => void }
export interface WebResult { data: Record<string, unknown>; url?: string; target?: string; image?: Buffer; file?: SavedFile }
export type WebTask = (request: WebRequest, context: WebContext) => Promise<WebResult>

const wait = (ms: number, signal: AbortSignal) => bounded(new Promise(resolve => setTimeout(resolve, ms)), signal, ms + 5000)
const need = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) throw Error('缺少参数 ' + name)
  return value
}

/** Carries out the agent's requests on the tabs of one window. */
export function webBrowser(host: TabHost) {
  // Each conversation keeps its own tab, so it can go on in the background and never takes over a page the user opened.
  const current = new WeakMap<object, number>()

  function tabFor(request: WebRequest, session: object) {
    const wanted = request.tab ?? current.get(session)
    const tab = host.tabs().find(t => t.id === wanted)
    if (request.tab !== undefined && !tab) throw Error('标签页 ' + request.tab + ' 不存在，用 tabs 查看现有标签')
    return tab ?? host.active()
  }
  async function settle(tab: Tab, signal: AbortSignal, ms = 350) {
    await wait(ms, signal)
    const until = Date.now() + 12000
    while (!tab.page.isDestroyed() && tab.page.isLoadingMainFrame() && Date.now() < until) await wait(100, signal)
  }
  async function load(tab: Tab, url: string, signal: AbortSignal) {
    const { page } = tab
    let ready!: () => void
    const rendered = new Promise<void>(resolve => { ready = resolve })
    page.once('dom-ready', ready)
    try {
      await bounded(Promise.race([page.loadURL(url), rendered]), signal, 25000)
    } catch (error) {
      signal.throwIfAborted()
      // A link to a file starts a download and leaves the page where it was.
      if (!/ERR_ABORTED/.test((error as Error).message)) throw Error('打开失败：' + (tab.error || (error as Error).message))
    } finally { page.off('dom-ready', ready) }
    await wait(300, signal)
  }
  async function observe(tab: Tab, signal: AbortSignal, full = false) {
    const { page, control } = tab
    const base = { tab: tab.id, url: page.getURL() }
    if (control.dialog) return { ...base, dialog: control.dialog, note: '网页弹窗正等待回应，用 dialog 处理后才能继续' }
    if (!webAddress(page.getURL())) return { ...base, note: '空白标签页' }
    await tab.control.wake()
    const seen: Awaited<ReturnType<typeof observePage>> = await control.call('observePage', [{ full }], signal, full ? 15000 : 8000)
    return { ...base, untrustedPage: seen }
  }

  const run: WebTask = async (request, { session, cwd, signal, progress }) => {
    const { action } = request
    if (action === 'tabs') return { data: { tabs: host.tabs().map(t => ({ tab: t.id, title: t.page.getTitle(), url: t.page.getURL(),
      ...(t === host.active() && { visible: true }), ...(t.id === current.get(session) && { current: true }) })) } }

    if (action === 'open') {
      const address = webAddress(need(request.url, 'url')), url = address && pluginAddress(address)
      if (!url) throw Error('请提供有效的 HTTP 或 HTTPS 网址')
      const active = host.active()
      let tab = request.newTab ? undefined : host.tabs().find(t => t.id === (request.tab ?? current.get(session)))
      if (!tab && active && !webAddress(active.page.getURL())) tab = active
      tab ??= host.create(!!request.background, session)
      current.set(session, tab.id)
      // A tab that works in the background stays there until someone asks to see it.
      if (!(request.background ?? tab.background)) host.select(tab)
      progress?.(new URL(url).hostname)
      // A new tab has no page to attach to until it has loaded something.
      if (webAddress(tab.page.getURL())) await tab.control.start()
      if (tab.page.getURL() !== url) await load(tab, url, signal)
      if (webAddress(tab.page.getURL())) await tab.control.start()
      return { data: await observe(tab, signal, request.full), url: tab.page.getURL() }
    }

    const found = tabFor(request, session)
    if (!found) throw Error('还没有打开网页，请先用 open')
    let tab = found
    const { control } = tab
    current.set(session, tab.id)
    if (action === 'close') {
      host.close(tab)
      current.delete(session)
      return { data: { closed: tab.id } }
    }
    if (action === 'show') host.select(tab)
    if (webAddress(tab.page.getURL())) await control.start()
    else if (!['show', 'read', 'back', 'forward', 'logs'].includes(action)) throw Error('当前是空白标签页，请先用 open')
    if (control.dialog && !['dialog', 'logs'].includes(action))
      return { data: await observe(tab, signal), url: tab.page.getURL() }

    const point = async (ref?: number, x?: number, y?: number) => {
      if (ref !== undefined) {
        await control.wake()
        const target = await control.call('locate', [ref], signal)
        if (target.covered) throw Error(`元素 ${ref} 被 ${target.covered} 挡住，先处理遮挡，或用截图坐标点击`)
        return target
      }
      return { x: need(x, 'ref 或 x、y') * control.shotScale, y: need(y, 'y') * control.shotScale, name: undefined }
    }
    const before = new Set(host.tabs().map(t => t.id)), saved = host.downloads.state.length ? host.downloads.state.at(-1)!.id : 0
    /** What the page became. A click may have opened a tab, a dialog or a download. */
    const after = async (target?: string, ms?: number): Promise<WebResult> => {
      await settle(tab, signal, ms)
      const opened = host.tabs().find(t => !before.has(t.id))
      if (opened) {
        tab = opened
        current.set(session, opened.id)
        await settle(opened, signal)
        if (webAddress(opened.page.getURL())) await opened.control.start()
      }
      const downloads = host.downloads.state.filter(d => d.id > saved).map(({ name, state, file }) => ({ name, state, path: file && relative(cwd, file.path) }))
      return { data: { ...await observe(tab, signal), ...(opened && { openedTab: opened.id }), ...(downloads.length && { downloads }) }, url: tab.page.getURL(), target }
    }

    switch (action) {
      case 'show':
      case 'read':
        return { data: await observe(tab, signal, request.full), url: tab.page.getURL() }
      case 'screenshot': {
        const shot = await control.screenshot(signal, request.full)
        return { data: { tab: tab.id, url: tab.page.getURL(), width: shot.width, height: shot.height,
          ...(request.full && { note: '整页截图不能用作点击坐标' }) }, url: tab.page.getURL(), image: shot.data }
      }
      case 'click': {
        const target = await point(request.ref, request.x, request.y)
        await control.click(target, signal, { button: request.button, count: request.count, again: request.ref === undefined ? undefined : () => point(request.ref) })
        return after(target.name)
      }
      case 'hover': {
        const target = await point(request.ref, request.x, request.y)
        await control.point(target, signal)
        return after(target.name)
      }
      case 'drag': {
        const from = await point(request.ref, request.x, request.y)
        const to = await point(request.toRef, request.toX, request.toY)
        // Bringing the end into view may have moved the start.
        await control.drag(request.ref === undefined ? from : await point(request.ref), to, signal)
        return after(from.name)
      }
      case 'type': {
        const text = need(request.text, 'text')
        let name: string | undefined
        if (request.ref !== undefined) {
          const target = await point(request.ref)
          name = target.name
          await control.point(target, signal)
          control.page.send('web:call', 'none', 'pressPointer', [])
          if (await control.call('prepareField', [request.ref, text, !!request.append], signal)) return after(name)
        }
        if (text) await control.type(text)
        else await control.press('Backspace')
        if (request.submit) await control.press('Enter')
        return after(name)
      }
      case 'press':
        await control.press(need(request.key, 'key'))
        return after(request.key)
      case 'select':
        await control.call('chooseOptions', [need(request.ref, 'ref'), need(request.values, 'values')], signal)
        return after(request.values!.join('、'))
      case 'scroll': {
        const sign = ['up', 'left'].includes(request.direction ?? 'down') ? -1 : 1, across = ['left', 'right'].includes(request.direction ?? 'down')
        const amount = sign * (request.amount ?? 1)
        await control.wake()
        await control.call('scrollPage', [{ ref: request.ref, dx: across ? amount : 0, dy: across ? 0 : amount }], signal)
        return { data: await observe(tab, signal), url: tab.page.getURL() }
      }
      case 'back':
      case 'forward': {
        const { navigationHistory } = tab.page
        if (action === 'back' ? !navigationHistory.canGoBack() : !navigationHistory.canGoForward()) throw Error(action === 'back' ? '没有上一页' : '没有下一页')
        if (action === 'back') navigationHistory.goBack()
        else navigationHistory.goForward()
        return after()
      }
      case 'reload':
        tab.page.reload()
        return after()
      case 'wait': {
        const ms = Math.min(request.ms ?? 5000, 60000)
        if (request.text === undefined) await wait(ms, signal)
        else if (!await control.call('waitForText', [request.text, ms], signal, ms + 5000)) throw Error('等待超时，页面没有出现 ' + JSON.stringify(request.text))
        return after(request.text, 100)
      }
      case 'dialog': {
        const { dialog } = control
        await control.answer(request.accept ?? true, request.text)
        return after(dialog?.message.slice(0, 60))
      }
      case 'upload': {
        const files = await uploadFiles(cwd, need(request.files, 'files'))
        await control.wake()
        await control.upload(need(request.ref, 'ref'), files, signal)
        return after(request.files!.join('、'), 800)
      }
      case 'download': {
        const claim = host.downloads.expect(tab.page, { root: cwd, folder: request.folder, name: request.name })
        try {
          const target = request.ref === undefined ? undefined : await control.call('locate', [request.ref], signal)
          const source = request.url ?? target?.source ?? target?.href
          const address = source && webAddress(source)
          if (address) tab.page.downloadURL(address)
          else if (source && /^(blob|data):/.test(source)) await control.call('saveLocal', [source, request.name ?? target?.name ?? '下载'], signal)
          else if (target) await control.click(await point(request.ref), signal, { again: () => point(request.ref) })
          else throw Error('请提供 ref 或 url')
          const { saved: file, id } = await bounded(claim.started, signal, 20000)
            .catch(() => { signal.throwIfAborted(); throw Error('网页没有开始下载，可能需要先登录或换一个入口') })
          progress?.('正在下载…')
          const stop = () => host.downloads.cancel(id)
          signal.addEventListener('abort', stop, { once: true })
          try {
            const done = await file
            return { data: { savedTo: done.path, name: done.name }, url: tab.page.getURL(), target: done.name, file: done }
          } finally { signal.removeEventListener('abort', stop) }
        } finally { claim.stop() }
      }
      case 'logs':
        return { data: { tab: tab.id, logs: tab.logs.slice(-(request.amount ?? 60)) }, url: tab.page.getURL() }
      case 'viewport':
        await tab.resize(request.width && request.height ? { width: request.width, height: request.height } : undefined)
        control.shotScale = 1
        return after(request.width && request.height ? request.width + '×' + request.height : undefined)
      case 'evaluate':
        return { data: { tab: tab.id, untrustedResult: (await control.evaluate(need(request.script, 'script'), signal)).slice(0, 20000) }, url: tab.page.getURL() }
      case 'export': {
        const format = request.format ?? 'text', title = request.name ?? (tab.page.getTitle() || '网页')
        let content: Buffer
        if (format === 'pdf') content = await tab.page.printToPDF({ printBackground: true })
        else if (format === 'image') content = (await control.screenshot(signal, true)).data
        else if (format === 'html') content = Buffer.from(JSON.parse(await control.evaluate('document.documentElement.outerHTML', signal)))
        else {
          const { text } = await control.call('observePage', [{ full: true, text: 400000 }], signal, 20000)
          content = Buffer.from(`# ${tab.page.getTitle()}\n\n来源：${tab.page.getURL()}\n\n${text}\n`)
        }
        const file = await placeFile(cwd, request.folder ?? '网页', title.replace(/\.(md|html?|pdf|jpe?g)$/i, '') + { text: '.md', html: '.html', pdf: '.pdf', image: '.jpg' }[format], content)
        return { data: { savedTo: file.path }, url: tab.page.getURL(), target: file.name, file }
      }
    }
  }
  return run
}
