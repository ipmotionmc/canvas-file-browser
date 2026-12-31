import { firstTokens } from '@core/pluginLook'
import { pluginCalls } from '@core/plugins'

/** Served to every plugin page as bohu.js. Plain JavaScript, since pages have no build step. */
export const pageLibrary = `(() => {
  const calls = ${JSON.stringify(Object.keys(pluginCalls))}
  const missed = new Map(), listeners = new Map(), waiting = new Map(), queue = []
  const root = document.documentElement, params = new URLSearchParams(location.search)
  const base = new URL('../file/', location.href.slice(0, location.href.indexOf('/ui/') + 4)).href
  const program = "", others = "", rest = path => String(path ?? '').replace(/^\\/+/, ''), place = path => {
    if (!program) throw Error('插件没有本机程序，或者它的权限已在「插件」里关闭')
    return program + rest(path)
  }
  let port, next = 0, finish, look, me = { id: 'owner', name: '', owner: true }
  const first = new Set(${JSON.stringify(firstTokens)}), sheet = document.createElement('style')
  const paint = value => {
    look = value
    root.dataset.theme = look.theme
    root.dataset.skin = look.skin
    root.dataset.motion = look.motion
    root.lang = look.locale
    root.style.colorScheme = look.theme
    const rest = []
    for (const [name, value] of Object.entries(look.tokens)) if (first.has(name)) root.style.setProperty('--' + name, value); else rest.push('--' + name + ':' + value)
    // Without any weight, so a page may use the same names for something of its own.
    sheet.textContent = ':where(:root){' + rest.join(';') + '}'
  }
  paint({ theme: 'light', locale: 'zh-CN', skin: '', motion: 'full', tokens: {}, ...JSON.parse(params.get('look') || '{}') })
  ;(document.head || root).prepend(sheet)
  const post = message => { if (port) port.postMessage(message); else queue.push(message) }
  const call = (method, args) => new Promise((resolve, reject) => {
    // Trailing gaps would arrive as null, which has its own meaning for some calls.
    while (args.length && args[args.length - 1] === undefined) args.pop()
    waiting.set(++next, { resolve, reject })
    try { post({ id: next, method, args: method === 'ui.download' ? args : JSON.parse(JSON.stringify(args)) }) } catch (error) { waiting.delete(next); reject(error) }
  })
  const report = text => post({ error: String(text).slice(0, 2000) })
  // A page that answers a missing picture itself has nothing to report.
  addEventListener('error', event => {
    // The browser only says that a size will be looked at again in the next frame.
    if (String(event.message).startsWith('ResizeObserver loop')) return
    return event.target && event.target.onerror && event.target !== window ? undefined : report(event.message ? event.message + (event.filename ? ' (' + event.filename.split('/ui/').pop() + ':' + event.lineno + ')' : '')
    : '无法加载 ' + ((event.target && (event.target.src || event.target.href)) || '').split('/ui/').pop())
  }, true)
  addEventListener('unhandledrejection', event => report(event.reason && event.reason.stack || event.reason))
  addEventListener('securitypolicyviolation', event => report('被安全策略阻止：' + event.violatedDirective + ' ' + event.blockedURI))
  const log = console.error
  // What went wrong is often a field of an object.
  const words = a => {
    if (!a || typeof a !== 'object') return String(a)
    if (a.stack || a.message) return a.stack || String(a)
    try { return JSON.stringify(a, (key, v) => v && typeof v === 'object' && typeof v.message === 'string' ? (v.name ? v.name + ': ' : '') + v.message : v).slice(0, 600) } catch { return String(a) }
  }
  console.error = (...args) => { log(...args); report(args.map(words).join(' ')) }
  const api = {
    ready: new Promise(resolve => { finish = resolve }),
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(listener)
      // An event can arrive while the page is still loading its scripts. It waits for whoever asks first.
      if (missed.has(name)) { const value = missed.get(name); missed.delete(name); queueMicrotask(() => listener(value)) }
      return () => listeners.get(name).delete(listener)
    },
    get look() { return look },
    /** One text out of several languages. Chinese readers would rather have the other Chinese than English. */
    t: texts => typeof texts === 'string' ? texts : texts[look.locale] ?? (look.locale === 'zh-TW' ? texts['zh-CN'] : look.locale === 'zh-CN' ? texts['zh-TW'] : undefined) ?? texts.en ?? Object.values(texts)[0] ?? '',
    url: (path = '') => base + path.split('/').map(encodeURIComponent).join('/'),
    site: (path, { online } = {}) => base.replace(/file\\/$/, online ? 'web/' : 'site/') + path.replace(/^project:/, '').split('/').map(encodeURIComponent).join('/'),
    thumb: (path = '', size = 320) => base.replace(/file\\/$/, 'thumb/') + size + '/' + path.split('/').map(encodeURIComponent).join('/'),
    /** The native program of the plugin. */
    server: { url: path => place(path), socket: path => place(path).replace(/^http/, 'ws') },
    /** The native program of another plugin. The window asks the user for whatever is missing. */
    async use(id, options) {
      if (!others) throw Error('需要在 plugin.json 的 uses 里写上 ' + id + '，或者权限「使用其他插件」已在「插件」里关闭')
      const loan = await api.plugins.use(id, options), url = path => others + id + '/' + rest(path)
      return { ...loan, url, socket: path => url(path).replace(/^http/, 'ws') }
    },
    /** Who has this page open. Known once it is ready. */
    get me() { return me },
    /** Writes a Blob of any size piece by piece. */
    async save(path, blob, progress) {
      const id = crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-' + String(Date.now()).slice(-12), step = 8 * 1024 * 1024
      let at = 0
      do {
        // Without a type the request stays a simple one, which a page without an origin may send.
        const part = new Blob([await blob.slice(at, at + step).arrayBuffer()])
        const response = await fetch(api.url(path) + '?id=' + id + '&at=' + at + '&total=' + blob.size, { method: 'POST', body: part })
        if (!response.ok) throw Error(await response.text() || '保存失败')
        at += step
        if (progress) progress(Math.min(1, at / (blob.size || 1)))
      } while (at < blob.size)
    },
    async thumbnail(source) {
      let canvas = source
      if (typeof source === 'string') {
        const image = new Image(), url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }))
        image.src = url
        await image.decode()
        canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth || 640
        canvas.height = image.naturalHeight || 400
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        URL.revokeObjectURL(url)
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      const bytes = await blob.arrayBuffer()
      post({ thumbnail: bytes })
    },
  }
  for (const name of calls) {
    const [group, method] = name.split('.')
    ;(api[group] = api[group] || {})[method] = (...args) => call(name, args)
  }
  // Methods a conversation may call on this page, one at a time.
  api.agent.serve = methods => { api.on('agent', async ({ id, method, input, cwd }) => {
    try {
      if (!Object.hasOwn(methods, method)) throw Error('没有名为 ' + method + ' 的方法')
      await api.agent.answer(id, { value: await methods[method](input, { cwd }) })
    } catch (error) { await api.agent.answer(id, { error: String(error && error.message || error).slice(0, 4000) }) }
  }); return api.agent.ready() }
  const hear = data => {
      if (data.id) {
        const entry = waiting.get(data.id)
        waiting.delete(data.id)
        if (entry) data.error === undefined ? entry.resolve(data.value) : entry.reject(Error(data.error))
        return
      }
      if (data.event === 'look') {
        const before = JSON.stringify(look)
        paint(data.value)
        if (before === JSON.stringify(look)) return
        // Pages written before there was a look listen for this one.
        for (const listener of listeners.get('theme') || []) listener({ theme: look.theme, colors: Object.fromEntries([...first].map(name => [name, look.tokens[name]])) })
      }
      if (!listeners.has(data.event)) missed.set(data.event, data.value)
      for (const listener of listeners.get(data.event) || []) listener(data.value)
  }
  // Opened by itself in a browser while it is written: the same calls, answered over the address it came from.
  if (parent === window || params.has('direct')) {
    let unsaved = false
    const own = location.href.slice(0, location.href.indexOf('/ui/') + 1)
    const send = body => fetch(own + 'call', { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
    const ui = {
      'ui.toast': (text, kind) => { const box = document.createElement('div'); box.textContent = text; box.setAttribute('role', 'status'); box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:28px;transform:translateX(-50%);padding:9px 16px;border-radius:9px;background:var(--text);color:var(--panel);font:14px var(--font)'; document.body.append(box); setTimeout(() => box.remove(), 2600); console.info('[toast' + (kind === 'bad' ? ' bad' : '') + '] ' + text) },
      'ui.dirty': on => { unsaved = on }, 'ui.copy': text => navigator.clipboard.writeText(text).catch(() => console.info('[copy] ' + text)), 'ui.browse': url => { console.info('[browse] ' + url) },
      'ui.export': path => { const link = document.createElement('a'); link.href = api.url(path); link.download = path.split('/').pop(); link.click() },
      'ui.download': (blob, name) => { const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000) },
    }
    port = { postMessage: async message => {
      if (message.error) return void send({ error: message.error }).catch(() => {})
      if (!message.id) return
      try { hear(ui[message.method] ? { id: message.id, value: await ui[message.method](...message.args) ?? null } : { id: message.id, ...await send(message) }) }
      catch (error) { hear({ id: message.id, error: '唐伯虎没有响应' }) }
    } }
    const events = new EventSource(own + 'events')
    events.onmessage = ({ data }) => { const message = JSON.parse(data); if (!message.reload) hear(message); else if (unsaved) ui['ui.toast']('插件已更新，保存后刷新页面'); else location.replace(new URL('../page/', own).href + (look.theme === 'dark' ? '?theme=dark' : '')) }
    window.bohu = api
    for (const message of queue.splice(0)) port.postMessage(message)
    finish({ target: { name: params.get('name') || document.title, folder: true }, theme: look.theme, locale: look.locale, readonly: false, device: innerWidth <= 690 ? 'phone' : 'computer' })
    return
  }
  addEventListener('message', event => {
    if (event.source !== parent || port || !event.data || event.data.bohu !== 'connect') return
    port = event.ports[0]
    port.onmessage = ({ data }) => {
      if (data.ping) return port.postMessage({ pong: data.ping, text: data.text ? document.body.innerText.slice(0, 5000) : undefined, over: Math.max(0, root.scrollWidth - innerWidth) })
      hear(data)
    }
    for (const message of queue.splice(0)) port.postMessage(message)
    if (event.data.context.me) me = event.data.context.me
    finish(event.data.context)
  })
  window.bohu = api
  parent.postMessage({ bohu: 'hello' }, '*')
})()
`
/** For one page. @param server where the program of its plugin is reached, so the page has it at once. @param others the same for plugins it uses */
export const libraryWith = (server: string, others = '') => pageLibrary.replace('const program = "", others = ""', () => 'const program = ' + JSON.stringify(server) + ', others = ' + JSON.stringify(others))

/** Started for each plugin process. It leaves with the application, even when that one crashed. */
export const runner = `import { pathToFileURL } from 'node:url'
// Zero means the whole group, so programs started here do not outlive the application.
process.on('disconnect', () => { if (process.platform !== 'win32') process.kill(0, 'SIGKILL'); process.exit(0) })
const { main, context } = JSON.parse(process.argv[2]), ending = new AbortController()
const running = new Map()
/** A message of the system, shown by the application. */
const notify = (title, text) => send({ notify: [String(title), text === undefined ? '' : String(text)] })
const send = message => { if (process.connected) process.send(message) }
const text = error => String(error && error.stack || error).slice(0, 4000)
process.on('uncaughtException', error => { console.error(text(error)); send({ fatal: text(error) }); process.exitCode = 1; setTimeout(() => process.exit(1), 50) })
process.on('unhandledRejection', error => { throw error })
let methods, begin
try {
  const plugin = (await import(pathToFileURL(main))).default
  begin = plugin && plugin.start
  methods = plugin && plugin.methods || typeof begin === 'function' && {}
  if (!methods || typeof methods !== 'object') throw Error('main 需要 export default { methods: { … } }')
} catch (error) { send({ fatal: text(error) }); process.exitCode = 1; setTimeout(() => process.exit(1), 50) }
const end = () => { ending.abort(); setTimeout(() => process.exit(0), 300) }
process.on('message', async ({ id, method, params, cancel, stop }) => {
  if (stop) return end()
  // Only whether it runs. Nothing of the plugin is called and nothing is printed.
  if (method === '__check__') return send({ id, value: null })
  if (cancel) return running.get(cancel)?.abort()
  const control = new AbortController()
  running.set(id, control)
  try {
    if (!Object.hasOwn(methods, method) || typeof methods[method] !== 'function') throw Error('没有名为 ' + method + ' 的方法')
    const value = await methods[method](params, { ...context, signal: control.signal, emit: (name, value) => send({ event: String(name), value, id }), notify })
    send({ id, value: value === undefined ? null : value })
  } catch (error) { console.error(text(error)); send({ id, error: String(error && error.message || error).slice(0, 1000) }) }
  finally { running.delete(id) }
})
if (methods) send({ ready: Object.keys(methods) })
if (methods && typeof begin === 'function') {
  // It gets a moment to put away what it holds. The host does not wait longer than two seconds.
  process.on('SIGTERM', end)
  await begin.call(null, { ...context, signal: ending.signal, emit: (name, value) => send({ event: String(name), value }), notify })
}
`
