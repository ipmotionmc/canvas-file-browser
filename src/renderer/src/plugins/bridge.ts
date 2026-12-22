import { pluginCalls, type PluginPage } from '@core/plugins'
import { usePreferences } from '../preferences/store'

/** The page draws with these, so it follows the theme and the skin of the workbench. */
export function pageTheme() {
  const { dark, palette } = usePreferences.getState(), { sidebar, panel, ink, muted, line, accent } = palette.ui
  return { theme: dark ? 'dark' : 'light', colors: { bg: sidebar, panel, text: ink, muted, line, accent, danger: dark ? '#e58a63' : '#b4491f' } }
}
export function pageAddress(page: PluginPage) {
  const { theme, colors } = pageTheme()
  return page.base + 'ui/' + page.page.split('/').map(encodeURIComponent).join('/') + '?' + new URLSearchParams({ theme, colors: JSON.stringify(colors), lang: usePreferences.getState().locale })
}

export interface PageHandlers {
  ready?(): void
  error?(text: string): void
  thumbnail?(data: ArrayBuffer): void
  /** Calls the window answers itself. */
  ui?(method: string, args: any[]): unknown
}
export interface PageLink { send(event: string, value: unknown): void; alive(ms: number): Promise<boolean>; /** What the page shows, for checking it. */ text(ms: number): Promise<string>; close(): void }

/**
 * Connect one sandboxed page. It has no origin, or one of its own, and no access to this window, so it can only ask through a private
 * port, and every request goes to the host with the token of the file it was opened with.
 */
export function connectPage(frame: HTMLIFrameElement, page: PluginPage, handlers: PageHandlers): PageLink {
  let port: MessagePort | undefined
  const pings = new Map<number, (text: string) => void>()
  let next = 0
  const answer = async ({ id, method, args }: { id: number; method: string; args: unknown[] }) => {
    try {
      const spec = Object.hasOwn(pluginCalls, method) ? pluginCalls[method as keyof typeof pluginCalls] : undefined
      let value: unknown
      if (spec && 'ui' in spec) {
        const parsed = spec.args.safeParse(args)
        if (!parsed.success || !handlers.ui) throw Error(method + ' 的参数无效')
        value = await handlers.ui(method, parsed.data)
      } else value = await window.desktop.plugins.call(page.token, method, args)
      port?.postMessage({ id, value: value ?? null })
    } catch (error) {
      // Electron puts its own prefix before the message of a rejected call.
      port?.postMessage({ id, error: (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '') })
    }
  }
  const hello = (event: MessageEvent) => {
    // A reload asks again and gets a fresh port. Other frames cannot pass as this one.
    if (event.source !== frame.contentWindow || event.data?.bohu !== 'hello') return
    port?.close()
    const channel = new MessageChannel()
    port = channel.port1
    port.onmessage = ({ data }) => {
      if (!data || typeof data !== 'object') return
      if (typeof data.pong === 'number') { pings.get(data.pong)?.(typeof data.text === 'string' ? data.text : ''); pings.delete(data.pong) }
      else if (typeof data.error === 'string') handlers.error?.(data.error)
      else if (data.thumbnail instanceof ArrayBuffer) handlers.thumbnail?.(data.thumbnail)
      else if (typeof data.id === 'number' && typeof data.method === 'string' && Array.isArray(data.args)) void answer(data)
    }
    const { theme } = pageTheme()
    frame.contentWindow!.postMessage({ bohu: 'connect', context: { target: { name: page.name, folder: page.folder, path: page.path }, theme, locale: usePreferences.getState().locale, readonly: page.readonly } }, '*', [channel.port2])
    handlers.ready?.()
  }
  window.addEventListener('message', hello)
  const ping = (ms: number, text = false) => new Promise<string | null>((done) => {
    if (!port) return done(null)
    const id = ++next
    const timer = setTimeout(() => { pings.delete(id); done(null) }, ms)
    pings.set(id, (value) => { clearTimeout(timer); done(value) })
    port.postMessage({ ping: id, text })
  })
  return {
    send: (event, value) => port?.postMessage({ event, value }),
    alive: async (ms) => !port || await ping(ms) !== null,
    text: async (ms) => await ping(ms, true) ?? '',
    close: () => { window.removeEventListener('message', hello); port?.close() },
  }
}
export function pageFrame(page: PluginPage) {
  const frame = document.createElement('iframe')
  // allow-same-origin only for a page the host serves from an address of its own, never from this window's.
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-pointer-lock' + (page.origin && new URL(page.base, location.href).host !== location.host ? ' allow-same-origin' : ''))
  frame.setAttribute('allow', 'autoplay; fullscreen; clipboard-write')
  frame.title = page.title
  frame.src = pageAddress(page)
  return frame
}
/** A page that only has to run, such as one that draws a picture. It keeps a real size, or nothing would be laid out. */
export function hiddenPage(page: PluginPage, handlers: PageHandlers) {
  const frame = pageFrame(page)
  frame.className = 'plugin-offscreen'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  const link = connectPage(frame, page, handlers)
  document.body.append(frame)
  return { frame, link, close: () => { link.close(); frame.remove() } }
}
