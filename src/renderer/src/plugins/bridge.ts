import { hostLook, type HostLook } from '@core/pluginLook'
import { appCall, pluginCalls, type PluginPage } from '@core/plugins'
import { phone } from '../sources/runtime'
import { usePreferences } from '../preferences/store'

/** The page draws with these, so it follows the theme, the skin and the language of the workbench. */
export function pageLook(dark = usePreferences.getState().dark): HostLook {
  const { locale, settings } = usePreferences.getState(), style = getComputedStyle(document.documentElement), font = (name: string) => style.getPropertyValue(name).trim() || style.fontFamily
  return hostLook({ settings, locale, reduce: settings.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches, font: font('--font-ui'), mono: font('--font-mono') }, dark)
}
export function pageAddress(page: PluginPage) {
  return page.base + 'ui/' + page.page.split('/').map(encodeURIComponent).join('/') + '?' + new URLSearchParams({ look: JSON.stringify(pageLook()) })
}

/** Hands something over to the user, who chooses where it goes. A page in a sandbox cannot do this itself. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim() || '未命名'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export interface PageHandlers {
  ready?(): void
  error?(text: string): void
  thumbnail?(data: ArrayBuffer): void
  /** Calls the window answers itself. */
  ui?(method: string, args: any[]): unknown
}
export interface PageLink { send(event: string, value: unknown): void; alive(ms: number): Promise<boolean>; /** What the page shows, and how much wider it is than its window, for checking it. */ text(ms: number): Promise<{ text: string; over: number }>; close(): void }

/**
 * Connect one sandboxed page. It has no origin, or one of its own, and no access to this window, so it can only ask through a private
 * port, and every request goes to the host with the token of the file it was opened with.
 */
export function connectPage(frame: HTMLIFrameElement, page: PluginPage, handlers: PageHandlers): PageLink {
  let port: MessagePort | undefined
  const pings = new Map<number, (answer: { text: string; over: number }) => void>()
  let next = 0
  const answer = async ({ id, method, args }: { id: number; method: string; args: unknown[] }) => {
    try {
      const spec = Object.hasOwn(pluginCalls, method) ? pluginCalls[method as keyof typeof pluginCalls] : undefined
      let value: unknown
      if (spec && 'ui' in spec) {
        if (page.app ? !appCall(method) : 'only' in spec) throw Error(method + (page.app ? ' 需要打开项目里的文件，独立界面不能使用' : ' 只能在独立界面里使用'))
        if ('project' in spec && !page.project) throw Error(method + ' 只能在项目界面里使用')
        if ('pick' in spec && !page.pick) throw Error(method + ' 只能在新建项目的选择页里使用')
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
      if (typeof data.pong === 'number') { pings.get(data.pong)?.({ text: typeof data.text === 'string' ? data.text : '', over: Number(data.over) || 0 }); pings.delete(data.pong) }
      else if (typeof data.error === 'string') handlers.error?.(data.error)
      else if (data.thumbnail instanceof ArrayBuffer) handlers.thumbnail?.(data.thumbnail)
      else if (typeof data.id === 'number' && typeof data.method === 'string' && Array.isArray(data.args)) void answer(data)
    }
    const look = pageLook()
    frame.contentWindow!.postMessage({ bohu: 'connect', context: { me: page.me, target: { name: page.name, folder: page.folder, path: page.path }, theme: look.theme, locale: look.locale, readonly: page.readonly, device: phone ? 'phone' : 'computer' } }, '*', [channel.port2])
    handlers.ready?.()
  }
  window.addEventListener('message', hello)
  const ping = (ms: number, text = false) => new Promise<{ text: string; over: number } | null>((done) => {
    if (!port) return done(null)
    const id = ++next
    const timer = setTimeout(() => { pings.delete(id); done(null) }, ms)
    pings.set(id, (value) => { clearTimeout(timer); done(value) })
    port.postMessage({ ping: id, text })
  })
  return {
    send: (event, value) => port?.postMessage({ event, value }),
    alive: async (ms) => !port || await ping(ms) !== null,
    text: async (ms) => await ping(ms, true) ?? { text: '', over: 0 },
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
