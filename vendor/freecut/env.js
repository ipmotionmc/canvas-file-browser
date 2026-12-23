// Loaded before the editor, in the page and in every worker. The page has no origin of its own:
// no storage, no service worker, no worker by address. This gives the editor what it expects.
(() => {
  const g = globalThis, page = typeof document !== 'undefined', MARK = '#bohu-media'
  const self = page ? document.currentScript.src : g.__bohuEnv
  // Missing in workers of a page without an origin.
  crypto.randomUUID ??= () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16))
  const own = (object, name, value) => Object.defineProperty(object, name, { value, configurable: true, writable: true })

  // ---- Files of the project, read piece by piece where they are ----
  const range = (url, start, end) => fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } }).then((r) => {
    if (r.status !== 206 && !(r.status === 200 && start === 0)) throw new DOMException('无法读取素材', 'NotReadableError')
    return r
  })
  const lazy = (blob, url, start, end) => {
    own(blob, 'size', end - start)
    own(blob, '__bohu', { url, start, end, name: blob.name, type: blob.type, lastModified: blob.lastModified })
    own(blob, 'slice', (from = 0, to = end - start, type = '') => {
      const size = end - start, at = (n) => Math.max(0, Math.min(size, n < 0 ? size + n : n)), a = at(from), b = Math.max(a, at(to))
      return a === b ? new Blob([], { type }) : lazy(new Blob([], { type }), url, start + a, start + b)
    })
    own(blob, 'arrayBuffer', () => range(url, start, end).then((r) => r.arrayBuffer()))
    own(blob, 'text', () => range(url, start, end).then((r) => r.text()))
    own(blob, 'stream', () => {
      let reader
      return new ReadableStream({
        async pull(c) { reader ??= (await range(url, start, end)).body.getReader(); const { done, value } = await reader.read(); done ? c.close() : c.enqueue(value) },
        cancel(reason) { return reader?.cancel(reason) },
      })
    })
    return blob
  }
  const revive = (s) => lazy(s.name === undefined ? new Blob([], { type: s.type }) : new File([], s.name, { type: s.type, lastModified: s.lastModified }), s.url, s.start, s.end)
  const WHOLE = 48 * 1024 * 1024, whole = new Map()
  /** A file in the project. Small ones become ordinary files, large ones are never loaded as a whole. */
  class ProjectFile {
    kind = 'file'
    constructor(info) { this.info = info; this.name = info.name }
    async getFile() {
      const { url, name } = this.info, head = await fetch(url, { headers: { Range: 'bytes=0-0' } })
      if (!head.ok) throw new DOMException('找不到素材：' + name, 'NotFoundError')
      const size = Number(/\/(\d+)$/.exec(head.headers.get('Content-Range') ?? '')?.[1] ?? this.info.size), type = head.headers.get('Content-Type') ?? ''
      void head.body?.cancel()
      const lastModified = this.info.mtime ?? 0
      if (size > WHOLE) return revive({ url, start: 0, end: size, name, type, lastModified })
      const key = url + ' ' + size + ' ' + lastModified
      if (!whole.has(key)) whole.set(key, fetch(url).then((r) => r.blob()).then((b) => new File([b], name, { type, lastModified })).catch((e) => { whole.delete(key); throw e }))
      if (whole.size > 12) whole.delete(whole.keys().next().value)
      return whole.get(key)
    }
    async isSameEntry(other) { return other?.info?.url === this.info.url }
    async queryPermission() { return 'granted' }
    async requestPermission() { return 'granted' }
    async createWritable() { throw new DOMException('素材只能读取', 'NotAllowedError') }
  }

  // ---- Messages between the page and its workers ----
  const plain = (v) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null }
  const pack = (v) => {
    if (typeof v !== 'object' || v === null) return v
    if (v.__bohu) return { __bohuFile: v.__bohu }
    if (v instanceof ProjectFile) return { __bohuHandle: v.info }
    const keys = Array.isArray(v) ? (typeof v[0] === 'object' ? v.keys() : []) : plain(v) ? Object.keys(v) : []
    let copy
    for (const key of keys) { const next = pack(v[key]); if (next !== v[key]) (copy ??= Array.isArray(v) ? [...v] : { ...v })[key] = next }
    return copy ?? v
  }
  const unpack = (v) => {
    if (typeof v !== 'object' || v === null) return v
    if (v.__bohuFile) return revive(v.__bohuFile)
    if (v.__bohuHandle) return new ProjectFile(v.__bohuHandle)
    if (Array.isArray(v) ? typeof v[0] === 'object' : plain(v)) for (const key of Object.keys(v)) { const next = unpack(v[key]); if (next !== v[key]) v[key] = next }
    return v
  }
  if (!page) addEventListener('message', (event) => { const data = unpack(event.data); if (data !== event.data) own(event, 'data', data) })
  if (g.Worker) {
    const Native = g.Worker
    g.Worker = class extends Native {
      constructor(url, options) {
        const at = String(url)
        if (at.startsWith('blob:')) super(at, options)
        else {
          // A module worker cannot start here. An ordinary one can, and it may load modules. Messages wait until they are there.
          const start = URL.createObjectURL(new Blob([`self.__bohuEnv = ${JSON.stringify(self)}; importScripts(self.__bohuEnv); {
            const early = []; let ready = false
            addEventListener('message', (e) => { if (!ready) { e.stopImmediatePropagation(); early.push(e) } })
            import(${JSON.stringify(at)}).then(() => { ready = true; for (const e of early) dispatchEvent(new MessageEvent('message', { data: e.data, ports: [...e.ports] })) }, (e) => setTimeout(() => { throw e }))
          }`], { type: 'text/javascript' }))
          super(start)
          setTimeout(() => URL.revokeObjectURL(start), 60_000)
        }
      }
      postMessage(message, options) { return super.postMessage(pack(message), options) }
    }
  }

  // ---- Addresses ----
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL), blobs = new Map()
  URL.createObjectURL = (value) => {
    if (value?.__bohu && value.__bohu.name !== undefined) return value.__bohu.url + MARK
    const url = create(value)
    if (page && value instanceof Blob) blobs.set(url, value)
    return url
  }
  URL.revokeObjectURL = (url) => { if (!String(url).endsWith(MARK)) { blobs.delete(url); revoke(url) } }
  g.__bohuObjectUrl = (url) => url.startsWith('blob:') || url.endsWith(MARK)

  // ---- Storage ----
  class Memory {
    #m = new Map()
    changed = () => {}
    get length() { return this.#m.size }
    key(n) { return [...this.#m.keys()][n] ?? null }
    getItem(k) { return this.#m.get(String(k)) ?? null }
    setItem(k, v) { this.#m.set(String(k), String(v)); this.changed() }
    removeItem(k) { this.#m.delete(String(k)); this.changed() }
    clear() { this.#m.clear(); this.changed() }
    all() { return Object.fromEntries(this.#m) }
    load(all) { for (const [k, v] of Object.entries(all ?? {})) this.#m.set(k, v) }
  }
  own(g, 'localStorage', new Memory())
  own(g, 'sessionStorage', new Memory())
  // The client gives every page an address of its own and clears what was kept there. Elsewhere there is no private
  // storage, or nobody to clear it, and the editor takes its own fallbacks.
  if (g.origin === 'null' || self.startsWith('http')) own(navigator, 'storage', { estimate: async () => ({ usage: 0, quota: 0 }), persisted: async () => true, persist: async () => true })
  g.BohuFile = ProjectFile
  if (!page) return

  // ---- The page only ----
  // Housekeeping advice of the decoder. It is not something that went wrong, and would be shown as such.
  const complain = console.error
  console.error = (...args) => /garbage collected without first being closed/.test(String(args[0])) ? console.warn(...args) : complain(...args)
  // Media of another address may only be drawn when it was asked for with permission.
  const media = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')
  const allow = (node, value) => { if (String(value).endsWith(MARK) && !node.crossOrigin) node.crossOrigin = 'anonymous' }
  Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...media, set(value) { allow(this, value); media.set.call(this, value) } })
  const set = Element.prototype.setAttribute
  HTMLMediaElement.prototype.setAttribute = function (name, value) { if (name === 'src') allow(this, value); return set.call(this, name, value) }
  // A page in a sandbox cannot start a download. What it wants to save goes into the project instead.
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    const blob = this.download && blobs.get(this.href)
    if (blob) g.bohuSave(this.download, blob); else click.call(this)
  }
})()
