import { hostLook, type HostLook } from '@core/pluginLook'
import { mayPass, type DialogOptions, type DialogState, type TextOptions } from '@core/pluginDialog'
import { appCall, insideCall, pluginCalls, type PluginPage } from '@core/plugins'
import { phone } from '../sources/runtime'
import { usePreferences } from '../preferences/store'
import type { PluginDialog } from './PluginDialog'

/** The page draws with these, so it follows the theme, the skin and the language of the workbench. */
export function pageLook(dark = usePreferences.getState().dark): HostLook {
  const { locale, settings } = usePreferences.getState(), style = getComputedStyle(document.documentElement), font = (name: string) => style.getPropertyValue(name).trim() || style.fontFamily
  return hostLook({ settings, locale, reduce: settings.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches, font: font('--font-ui'), mono: font('--font-mono') }, dark)
}
export function pageAddress(page: PluginPage, query?: Record<string, string>) {
  const [file, at] = page.page.split('#')
  return page.base + 'ui/' + file.split('/').map(encodeURIComponent).join('/') + '?' + new URLSearchParams({ ...query, look: JSON.stringify(pageLook()) }) + (at ? '#' + at : '')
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
  /** Something went wrong in a page of another plugin inside it. */
  inside?(text: string): void
  /** Something else is in front of it, so it must not ask or cover the window. */
  hidden?(): boolean
  /** Calls the window answers itself. */
  ui?(method: string, args: any[]): unknown
}
/** More than anybody has open one above the other. */
const MOST_DIALOGS = 4
export interface PageLink { /** An event for one of the pages inside it, by its token. */ pass(token: string, event: string, value: unknown): void; send(event: string, value: unknown): void; alive(ms: number): Promise<boolean>; /** Something is being edited over the window for it, which would be lost with the page. */ busy(): boolean; /** What the page shows, and how much wider it is than its window, for checking it. */ text(ms: number): Promise<{ text: string; over: number }>; close(): void }

/**
 * Connect one sandboxed page. It has no origin, or one of its own, and no access to this window, so it can only ask through a private
 * port, and every request goes to the host with the token of the file it was opened with.
 */
export function connectPage(frame: HTMLIFrameElement, page: PluginPage, handlers: PageHandlers): PageLink {
  let port: MessagePort | undefined
  /** Pages of other plugins that it shows, by their token. */
  const inside = new Map<string, MessagePort>()
  /** Pages of other plugins that it shows over the window, by their token. */
  const dialogs = new Map<string, { frame: HTMLIFrameElement; port: MessagePort; dialog: PluginDialog }>()
  /** Texts being edited over the window. */
  const texts = new Set<() => void>()
  const pings = new Map<number, (answer: { text: string; over: number }) => void>()
  let next = 0
  const over = async (token: string, key: string, name: string, options: DialogOptions) => {
    if (dialogs.size + texts.size >= MOST_DIALOGS) throw Error('同时打开的弹窗太多，请先关闭一些')
    // Loaded with the first one. What connects pages is needed by everything, this is not.
    const [{ pluginDialog }, own] = await Promise.all([import('./PluginDialog'), window.desktop.plugins.dialog(token, key, name)])
    if (closed) { void window.desktop.plugins.call(token, 'extensions.close', [own.token]).catch(() => {}); throw Error('插件页面已关闭') }
    const frame = pageFrame({ ...own, title: options.title }, options.query), { port1, port2 } = new MessageChannel()
    port1.onmessage = ({ data, ports }) => { if (mayPass(data)) frame.contentWindow?.postMessage(data, '*', [...ports]) }
    const dialog = pluginDialog(frame, options, (what, value) => port1.postMessage({ bohu: 'dialog', what, value }))
    dialogs.set(own.token, { frame, port: port1, dialog })
    return { id: own.token, port: port2 }
  }
  const edit = async (options: TextOptions) => {
    const { textDialog } = await import('./PluginDialog')
    if (closed) return null
    if (dialogs.size + texts.size >= MOST_DIALOGS) throw Error('同时打开的弹窗太多，请先关闭一些')
    const { text, close } = textDialog(options)
    texts.add(close)
    return text.finally(() => texts.delete(close))
  }
  const shut = (id: string) => {
    inside.get(id)?.close()
    inside.delete(id)
    const open = dialogs.get(id)
    if (!open) return
    dialogs.delete(id)
    open.port.close()
    open.dialog.close()
  }
  const answer = async (page: PluginPage, to: () => MessagePort | undefined, { id, method, args }: { id: number; method: string; args: unknown[] }) => {
    try {
      const spec = Object.hasOwn(pluginCalls, method) ? pluginCalls[method as keyof typeof pluginCalls] : undefined
      let value: unknown, port: MessagePort | undefined
      if (spec && 'ui' in spec) {
        if (page.inside && !insideCall(method)) throw Error(method + ' 不能在扩展的界面里使用')
        if (page.app ? !appCall(method) : 'only' in spec) throw Error(method + (page.app ? ' 需要打开项目里的文件，独立界面不能使用' : ' 只能在独立界面里使用'))
        if ('project' in spec && !page.project) throw Error(method + ' 只能在项目界面里使用')
        if ('pick' in spec && !page.pick) throw Error(method + ' 只能在新建项目的选择页里使用')
        const parsed = spec.args.safeParse(args)
        if (!parsed.success || !handlers.ui) throw Error(method + ' 的参数无效')
        const own = method === 'ui.confirm' || method === 'ui.editText' || method === 'extensions.dialog'
        if (own && handlers.hidden?.()) throw Error('界面没有显示，不能打开弹窗')
        if (method === 'extensions.dialog') { const [key, name, options] = parsed.data as [string, string, DialogOptions], open = await over(page.token, key, name, options); port = open.port; value = { id: open.id } }
        else if (method === 'extensions.setDialog') dialogs.get(parsed.data[0] as string)?.dialog.set(parsed.data[1] as DialogState)
        else if (method === 'ui.editText') value = await edit(parsed.data[0] as TextOptions)
        else if (method === 'ui.confirm') value = await (await import('../ui/confirm')).confirmed(parsed.data[0] as { title: string; detail?: string; action: string; stay?: string; safe?: boolean })
        else value = await handlers.ui(method, parsed.data)
      } else value = await window.desktop.plugins.call(page.token, method, args)
      if (method === 'extensions.close') shut(String(args[0]))
      to()?.postMessage({ id, value: value ?? null }, port ? [port] : [])
    } catch (error) {
      // Electron puts its own prefix before the message of a rejected call.
      to()?.postMessage({ id, error: (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '') })
    }
  }
  const answered = (data: any) => { pings.get(data.pong)?.({ text: typeof data.text === 'string' ? data.text : '', over: Number(data.over) || 0 }); pings.delete(data.pong) }
  const isCall = (data: any) => typeof data.id === 'number' && typeof data.method === 'string' && Array.isArray(data.args)
  const context = (page: PluginPage) => { const look = pageLook(); return { me: page.me, target: { name: page.name, folder: page.folder, path: page.path }, theme: look.theme, locale: look.locale, readonly: page.readonly, device: phone ? 'phone' : 'computer' } }
  /** A page of another plugin inside this one. It speaks for itself, with what its own plugin may do. */
  const welcome = async (source: Window, secret: string) => {
    const own = await window.desktop.plugins.inside(page.token, secret).catch(() => undefined)
    if (!own || closed) return
    inside.get(own.token)?.close()
    const channel = new MessageChannel()
    inside.set(own.token, channel.port1)
    channel.port1.onmessage = ({ data }) => {
      if (!data || typeof data !== 'object') return
      if (typeof data.pong === 'number') answered(data)
      else if (typeof data.error === 'string') { void window.desktop.plugins.report(own.token, data.error).catch(() => {}); handlers.inside?.(own.title + '：' + data.error) }
      else if (isCall(data)) void answer(own, () => inside.get(own.token), data)
    }
    source.postMessage({ bohu: 'connect', context: context(own) }, '*', [channel.port2])
  }
  let closed = false
  const hello = (event: MessageEvent) => {
    const source = event.source as Window | null, own = source && [...dialogs.values()].find((d) => d.frame.contentWindow === source)
    if (own && mayPass(event.data)) return own.port.postMessage(event.data, [...event.ports])
    if (event.data?.bohu !== 'hello') return
    if (typeof event.data.secret === 'string') { if (own || source?.parent === frame.contentWindow) void welcome(source!, event.data.secret); return }
    // A reload asks again and gets a fresh port. Other frames cannot pass as this one.
    if (source !== frame.contentWindow) return
    port?.close()
    for (const id of [...dialogs.keys()]) { shut(id); void window.desktop.plugins.call(page.token, 'extensions.close', [id]).catch(() => {}) }
    for (const close of [...texts]) close()
    const channel = new MessageChannel()
    port = channel.port1
    port.onmessage = ({ data }) => {
      if (!data || typeof data !== 'object') return
      if (typeof data.pong === 'number') answered(data)
      else if (typeof data.error === 'string') handlers.error?.(data.error)
      else if (data.thumbnail instanceof ArrayBuffer) handlers.thumbnail?.(data.thumbnail)
      else if (isCall(data)) void answer(page, () => port, data)
    }
    frame.contentWindow!.postMessage({ bohu: 'connect', context: context(page) }, '*', [channel.port2])
    handlers.ready?.()
  }
  window.addEventListener('message', hello)
  const ping = (ms: number, text = false, to = port) => new Promise<{ text: string; over: number } | null>((done) => {
    if (!to) return done(null)
    const id = ++next
    const timer = setTimeout(() => { pings.delete(id); done(null) }, ms)
    pings.set(id, (value) => { clearTimeout(timer); done(value) })
    to.postMessage({ ping: id, text })
  })
  return {
    // How things look is the same for all of them.
    send: (event, value) => { port?.postMessage({ event, value }); if (event === 'look') for (const each of inside.values()) each.postMessage({ event, value }) },
    pass: (token, event, value) => inside.get(token)?.postMessage({ event, value }),
    busy: () => dialogs.size + texts.size > 0,
    alive: async (ms) => !port || await ping(ms) !== null,
    text: async (ms) => {
      const [own, ...others] = await Promise.all([ping(ms, true), ...[...inside.values()].map((to) => ping(ms, true, to))])
      return { text: [own?.text, ...others.map((o) => o?.text.trim() && '界面里的文字：' + o.text)].filter(Boolean).join('\n'), over: own?.over ?? 0 }
    },
    close: () => { closed = true; window.removeEventListener('message', hello); port?.close(); for (const id of [...dialogs.keys()]) shut(id); for (const close of [...texts]) close(); for (const each of inside.values()) each.close() },
  }
}
export function pageFrame(page: PluginPage, query?: Record<string, string>) {
  const frame = document.createElement('iframe')
  // allow-same-origin only for a page the host serves from an address of its own, never from this window's.
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-pointer-lock' + (page.origin && new URL(page.base, location.href).host !== location.host ? ' allow-same-origin' : ''))
  frame.setAttribute('allow', 'autoplay; fullscreen; clipboard-write')
  frame.title = page.title
  frame.src = pageAddress(page, query)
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
