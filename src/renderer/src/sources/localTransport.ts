import type { Transport } from '../../../preload/api'

/** Calls go over HTTP, events over one stream. A tab that slept past its server state reloads. */
export function localTransport(): Transport {
  const client = crypto.randomUUID()
  const listeners = new Map<string, Set<(event: unknown, ...args: any[]) => void>>()
  let connected = false
  const online = (on: boolean) => window.dispatchEvent(new CustomEvent('bohu:online', { detail: on }))
  const events = new EventSource('/api/events?client=' + client)
  events.onopen = () => online(true)
  /** The browser gives up for good when it was turned away. The page then says why: this phone was removed, or the link is old. */
  const again = async () => {
    if (await fetch('/api/session').catch(() => null)) location.reload()
    else setTimeout(again, 3000)
  }
  events.onerror = () => {
    online(false)
    if (events.readyState === EventSource.CLOSED) setTimeout(again, 1000)
  }
  events.onmessage = ({ data }) => {
    const { channel, args } = JSON.parse(data)
    if (channel === 'host:reload') return location.reload()
    if (channel === 'host:hello') {
      if (connected && args[0]) location.reload()
      connected = true
      return
    }
    for (const listener of [...listeners.get(channel) ?? []]) listener(null, ...args)
  }
  const invoke: Transport['invoke'] = async (channel, ...args) => {
    // JSON turns undefined into null, which handlers would read as an explicit value.
    while (args.length && args.at(-1) === undefined) args.pop()
    const res = await fetch('/api/call/' + encodeURIComponent(channel), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client': client }, body: JSON.stringify(args),
    })
    if (res.status === 204) return undefined
    if (res.ok && res.headers.get('Content-Type') === 'application/octet-stream') return new Uint8Array(await res.arrayBuffer())
    const value = await res.json()
    if (!res.ok) throw Error(value?.error ?? '本机服务不可用')
    return value
  }
  return {
    invoke,
    send: (channel, ...args) => { void invoke(channel, ...args).catch(() => {}) },
    on: (channel, listener) => {
      let set = listeners.get(channel)
      if (!set) listeners.set(channel, set = new Set())
      set.add(listener)
    },
    removeListener: (channel, listener) => { listeners.get(channel)?.delete(listener) },
  }
}
