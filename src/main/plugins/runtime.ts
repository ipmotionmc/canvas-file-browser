import { healthCheck } from './health'
import { draftStore } from './drafts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app, dialog, session, WebContentsView, type BrowserWindow } from 'electron'
import type { PluginAction, Health } from '@core/plugins'
import type { Package } from './catalog'
import { pluginAccess } from './access'
import sdk from './guest.ts?guest'
import { supervise } from './rpc'

export const pluginScheme = 'bohu-plugin'
const policy = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'unsafe-inline'",
  "img-src 'self' blob: data:", "media-src 'self' blob:", "connect-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "worker-src 'none'",
].join('; ')

type Role = 'view' | 'logic'

// Each role has its own in-memory Chromium partition. Reuse the partitions
// across opens, but issue a fresh origin and revoke the old routes on close.
export function partition(win: BrowserWindow, role: Role | 'thumbnail') {
  const isolated = session.fromPartition('plugin-' + win.id + '-' + role, { cache: false })
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_page, _name, answer) => answer(false))
  isolated.on('will-download', event => event.preventDefault())
  let route: { origin: string; serve: (request: Request) => Promise<Response> } | undefined
  isolated.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !route || !details.url.startsWith(route.origin + '/') })
  })
  isolated.protocol.handle(pluginScheme, request => {
    if (!route || !request.url.startsWith(route.origin + '/')) return new Response(null, { status: 410 })
    return route.serve(request)
  })
  win.once('closed', () => isolated.protocol.unhandle(pluginScheme))

  return (pkg: Package, access: ReturnType<typeof pluginAccess> | null, fail: () => void) => {
    const origin = pluginScheme + '://' + randomUUID() + '.local'
    const mode = role !== 'view' ? 'logic' : pkg.logic ? 'paired' : 'view'
    const content = '<script>window.bohuRole="' + mode + '"</script><script src="/sdk.js"></script>' +
      (role !== 'view' ? '<script src="/logic.js"></script>' : pkg.view)
    route = {
      origin,
      async serve(request) {
        if (request.url === origin + '/') {
          return new Response('<!doctype html><meta charset="utf-8">' + content, {
            headers: { 'Content-Type': 'text/html;charset=utf-8', 'Content-Security-Policy': policy, 'Cache-Control': 'no-store' },
          })
        }
        if (request.url === origin + '/sdk.js') return new Response(sdk, { headers: { 'Content-Type': 'text/javascript' } })
        if (role === 'view' && access) return access(request)
        if (request.url === origin + '/logic.js') return new Response(pkg.logic, { headers: { 'Content-Type': 'text/javascript' } })
        return new Response(null, { status: 403 })
      },
    }
    const view = new WebContentsView({ webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, navigateOnDragDrop: false, disableDialogs: true,
      preload: join(__dirname, '../preload/plugin.js'), devTools: false,
    } })
    view.setVisible(false)
    const page = view.webContents
    page.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-navigate', event => event.preventDefault())
    page.on('will-redirect', event => event.preventDefault())
    if (role !== 'view') page.setAudioMuted(true)
    page.on('destroyed', fail)
    page.on('render-process-gone', fail)
    page.on('unresponsive', fail)
    return {
      view,
      load: () => page.loadURL(origin + '/'),
      close() {
        if (route?.origin === origin) route = undefined
        page.off('destroyed', fail)
        page.off('render-process-gone', fail)
        page.off('unresponsive', fail)
        if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false })
        void isolated.clearStorageData({ origin }).catch(() => {})
      },
    }
  }
}

export function pluginRuntime(win: BrowserWindow, data: string) {
  const createView = partition(win, 'view')
  const createLogic = partition(win, 'logic')
  return (root: string, target: string, pkg: Package, current: () => boolean, onError: (reason: string) => void, changed: (dirty: boolean) => void,
    status: (health: Omit<Health, 'key'>) => void) => {
    let closed = false
    const stop = (reason: string) => { if (!closed && current()) onError(reason) }
    const fail = () => stop('Plugin process stopped responding')
    let disconnect: (() => void) | undefined
    let dirty = false
    const drafts = draftStore(data, root, target, pkg.digest)
    const access = pluginAccess(root, target, pkg.manifest, () => !closed && current(), async path => {
      const result = await dialog.showMessageBox(win, {
        type: 'question', message: 'Allow this plugin to replace the project marker?',
        detail: pkg.manifest.name + '\n' + path, buttons: ['Cancel', 'Save'], defaultId: 0, cancelId: 0,
      })
      return result.response === 1
    }, drafts, value => { dirty = value; changed(value) })
    const tab = createView(pkg, access, fail)
    let logic: ReturnType<typeof createLogic> | undefined
    try {
      if (pkg.logic) logic = createLogic(pkg, access, fail)
      win.contentView.addChildView(tab.view)
    } catch (error) {
      access.close()
      tab.close()
      logic?.close()
      throw error
    }
    let warning = ''
    const roles = [tab.view.webContents, ...(logic ? [logic.view.webContents] : [])].map(page => {
      page.on('console-message', event => {
        if (event.level === 'error' || event.level === 'warning') warning = event.message.slice(0, 220)
      })
      return { page, check: healthCheck() }
    })
    const monitor = setInterval(() => {
      if (!current() || closed) return
      const metrics = app.getAppMetrics()
      let memory = 0, cpu = 0
      for (const { page, check } of roles) {
        if (page.isDestroyed()) return fail()
        const item = metrics.find(m => m.pid === page.getOSProcessId())
        if (!item) continue
        const reason = check(Date.now(), item.memory.workingSetSize, item.cpu.cumulativeCPUUsage)
        if (reason) return stop(reason)
        memory += item.memory.workingSetSize
        cpu += Math.max(0, item.cpu.percentCPUUsage)
      }
      status({ memory: Math.round(memory / 1024), cpu: Math.round(cpu), roles: roles.length, warning })
    }, 2000)
    const timer = setTimeout(() => stop('Plugin startup timed out'), 15000)
    Promise.all([tab.load(), logic?.load()]).then(() => {
      clearTimeout(timer)
      if (!logic || closed || !current()) return
      disconnect = supervise(tab.view.webContents, logic.view.webContents, stop)
    }).catch(fail)
    return {
      async confirmClose() {
        if (!dirty || !current()) return true
        const draft = await drafts.read()
        if (!draft || !current()) return true
        const answer = await dialog.showMessageBox(win, {
          type: 'question', message: 'Close the edited project?',
          detail: pkg.manifest.name + '\n' + target,
          buttons: ['Keep local draft', 'Save to project', 'Discard draft', 'Cancel'], defaultId: 0, cancelId: 3,
        })
        if (!current() || answer.response === 3) return false
        if (answer.response === 0) return true
        // Never discard a newer draft if the guest advanced during the prompt.
        if (JSON.stringify(await drafts.read()) !== JSON.stringify(draft) || !current()) return false
        if (answer.response === 2) {
          await drafts.discard()
          return true
        }
        const result = await access(new Request('bohu-plugin://host/save?revision=' + draft.revision,
          { method: 'POST', body: JSON.stringify(draft.value) }))
        if (result.status === 409 && current()) await dialog.showMessageBox(win, {
          type: 'warning', message: 'The project changed. Your local draft is still available.',
        })
        return result.ok
      },
      close() {
        if (closed) return
        closed = true
        clearInterval(monitor)
        disconnect?.()
        access.close()
        clearTimeout(timer)
        if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
        tab.close()
        logic?.close()
      },
      display(action: Extract<PluginAction, { action: 'show' | 'hide' }>) {
        if (closed) return
        const visible = action.action === 'show'
        if (tab.view.getVisible() !== visible) tab.view.webContents.send('plugin:visibility', visible)
        tab.view.webContents.setAudioMuted(!visible)
        if (!visible) return tab.view.setVisible(false)
        const bounds = win.getContentBounds()
        const x = Math.round(action.x), y = Math.round(action.y)
        const width = Math.min(bounds.width - x, Math.round(action.width))
        const height = Math.min(bounds.height - y, Math.round(action.height))
        if (width < 1 || height < 1) return tab.view.setVisible(false)
        tab.view.setBounds({ x, y, width, height })
        tab.view.setVisible(true)
      },
    }
  }
}
