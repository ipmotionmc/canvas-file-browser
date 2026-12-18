import '../../core/pluginCsp'
import { z } from 'zod'
import { assetPage, bounded, hash, info, record, replySchema, requestSchema, snapshot, table } from '../../core/pluginWire'


type Options = { signal?: AbortSignal; progress?: (fraction: number) => void }
const scope = window as Window & {
  bohuRole?: string
  run?: (input: unknown, options: Options) => Promise<unknown> | unknown
}
function receive(accept: (port: MessagePort) => void) {
  function listener(event: MessageEvent) {
    if (event.source !== window || event.data !== 'bohu:port' || event.ports.length !== 1) return
    window.removeEventListener('message', listener)
    accept(event.ports[0])
  }
  window.addEventListener('message', listener)
}

function startLogic(port: MessagePort) {
  if (typeof scope.run !== 'function') return port.postMessage({ type: 'missing' })
  const jobs = new Map<number, AbortController>()
  port.onmessage = async event => {
    const message = requestSchema.safeParse(event.data)
    if (!message.success) return
    const { id } = message.data
    if (message.data.type === 'cancel') return jobs.get(id)?.abort()
    const controller = new AbortController()
    jobs.set(id, controller)
    let last = 0
    try {
      const value = await scope.run!(message.data.input, {
        signal: controller.signal,
        progress(fraction) {
          if (Date.now() - last < 60 || !Number.isFinite(fraction) || !jobs.has(id)) return
          last = Date.now()
          port.postMessage({ type: 'progress', id, progress: Math.min(1, Math.max(0, fraction)) })
        },
      })
      if (!bounded(value)) throw Error('Logic result exceeds budget')
      port.postMessage({ type: 'ok', id, value: value ?? null })
    } catch (error) {
      port.postMessage({ type: 'error', id, error: String(error).slice(0, 1024) })
    } finally { jobs.delete(id) }
  }
  port.postMessage({ type: 'ready' })
}

function startView(hasLogic: boolean) {
  const waiting = new Map<number, (result: z.infer<typeof replySchema>) => void>()
  let serial = 0
  const connected = new Promise<MessagePort>(resolve => {
    if (hasLogic) receive(port => {
      port.onmessage = event => {
        const parsed = replySchema.safeParse(event.data)
        if (parsed.success) waiting.get(parsed.data.id)?.(parsed.data)
      }
      resolve(port)
    })
  })
  function run(input: unknown, options: Options = {}) {
    return new Promise<unknown>((resolve, reject) => {
      if (!hasLogic) return reject(Error('No logic process declared'))
      if (waiting.size >= 8 || !bounded(input)) return reject(Error('Logic request exceeds budget'))
      const id = ++serial
      const cancel = () => {
        waiting.delete(id)
        void connected.then(port => port.postMessage({ type: 'cancel', id }))
        reject(new DOMException('Canceled', 'AbortError'))
      }
      if (options.signal?.aborted) return cancel()
      options.signal?.addEventListener('abort', cancel, { once: true })
      waiting.set(id, result => {
        if (result.type === 'progress') return options.progress?.(result.progress)
        waiting.delete(id)
        options.signal?.removeEventListener('abort', cancel)
        if (result.type === 'error') reject(Error(result.error))
        else resolve(result.value)
      })
      void connected.then(port => {
        if (waiting.has(id)) port.postMessage({ type: 'call', id, input: input ?? null })
      }).catch(error => waiting.get(id)?.({ type: 'error', id, error: String(error) }))
    })
  }

  async function request(route: string, options?: RequestInit) {
    const response = await fetch('/' + route, options)
    if (!response.ok) throw Object.assign(Error('Plugin request failed (' + response.status + ')'), { status: response.status })
    return response
  }
  async function page(path = '', cursor?: string) {
    const params = new URLSearchParams({ path })
    if (cursor) params.set('cursor', cursor)
    return assetPage.parse(await (await request('page?' + params)).json())
  }
  async function* pages(path = '') {
    let next: string | null = null
    do {
      const batch = await page(path, next ?? undefined)
      yield batch.items
      next = batch.next
    } while (next)
  }
  const sdk = Object.freeze({
    info: async () => info.parse(await (await request('info')).json()),
    marker: async () => record.parse(await (await request('marker')).json()),
    snapshot: async () => snapshot.parse(await (await request('snapshot')).json()),
    table: async () => table.parse(await (await request('table')).json()),
    text: async (path = '') => (await request('text?path=' + encodeURIComponent(path))).text(),
    list: async (path = '') => {
      const all = []
      for await (const items of pages(path)) all.push(...items)
      return all
    },
    page, pages, run,
    onVisibility(notify: (visible: boolean) => void) {
      const receive = (event: MessageEvent) => {
        if (event.source === window && (event.data === 'bohu:resume' || event.data === 'bohu:suspend'))
          notify(event.data === 'bohu:resume')
      }
      window.addEventListener('message', receive)
      return () => window.removeEventListener('message', receive)
    },
    checkpoint: async (value: unknown, revision: string) => {
      await request('draft?revision=' + hash.parse(revision), { method: 'POST', body: JSON.stringify(value) })
    },
    restore: async () => snapshot.nullable().parse(await (await request('draft')).json()),
    discard: async () => { await request('draft', { method: 'DELETE' }) },
    observe(path: string, notify: (available: boolean) => void) {
      let last: string | undefined, disposed = false
      let timer: ReturnType<typeof setTimeout>
      async function check() {
        const stamp = await request('stamp?path=' + encodeURIComponent(path)).then(r => r.text()).catch(() => '')
        if (disposed) return
        if (last !== undefined && stamp !== last) notify(!!stamp)
        last = stamp
        timer = setTimeout(check, 2000)
      }
      void check()
      return () => { disposed = true; clearTimeout(timer) }
    },
    asset: (path = '') => '/asset?path=' + encodeURIComponent(path),
    save: async (marker: unknown, revision?: string) => {
      const query = revision === undefined ? '' : '?revision=' + hash.parse(revision)
      const result = await request('save' + query, { method: 'POST', body: JSON.stringify(marker) })
      return hash.parse(result.headers.get('X-Revision'))
    },
  })
  Object.defineProperty(window, 'bohu', { value: sdk })
}
// Package code can validate its own domain-specific records without bundling
// a second copy of the validation library.
Object.defineProperty(window, 'bohuZod', { value: z })
if (scope.bohuRole === 'logic') receive(startLogic)
else startView(scope.bohuRole === 'paired')
