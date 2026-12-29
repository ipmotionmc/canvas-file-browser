import { networkInterfaces } from 'node:os'
import { privateAddress, type PhoneStatus } from '@core/phone'
import type { Broadcast, Registry } from '../host'
import { phoneDevices } from './devices'
import { phoneServer, type PhoneServerOptions } from './server'

export const phonePort = 8799
/** This computer on its local networks. Real network cards come before the ones of virtual machines and tunnels. */
export function localAddresses(all = networkInterfaces()) {
  const virtual = /^(utun|bridge|vmnet|vnic|veth|docker|br-|virbr|vEthernet|VMware|VirtualBox|llw|awdl|Tailscale|ZeroTier)/i
  return Object.entries(all).flatMap(([name, list]) => (list ?? []).filter(a => a.family === 'IPv4' && !a.internal && privateAddress(a.address) && !a.address.startsWith('169.254.')).map(a => ({ address: a.address, rank: Number(virtual.test(name)) })))
    .sort((a, b) => a.rank - b.rank).map(a => a.address)
}

export interface PhoneAccessOptions extends Omit<PhoneServerOptions, 'devices' | 'changed'> {
  directory: string
  /** Tells the computer's own windows. */
  notify: Broadcast
  /** Keeps the computer awake while a phone is using it. */
  awake?(on: boolean): void
  addresses?: () => string[]
  bind?: string
}
/** Off until somebody turns it on, and off again the next time the application starts. Handlers are collected
 * from the start, so turning it on later offers the same ones as the windows have. */
export function phoneAccess(o: PhoneAccessOptions) {
  const devices = phoneDevices(o.directory), handlers = new Map<string, Parameters<Registry['handle']>[1]>()
  const addresses = o.addresses ?? localAddresses
  let server: ReturnType<typeof phoneServer> | undefined, port = 0, chosen = '', error: string | undefined, busy: Promise<unknown> = Promise.resolve(), told = ''
  const status = (): PhoneStatus => {
    const all = server ? addresses() : [], address = all.includes(chosen) ? chosen : all[0]
    return { on: !!server, addresses: all, devices: devices.list(id => server?.online(id) ?? false), requests: server ? devices.requests() : [], ...(error && { error }),
      ...(address && { address: 'http://' + address + ':' + port, link: 'http://' + address + ':' + port + '/#pair=' + devices.code() }) }
  }
  const changed = () => {
    const next = status(), text = JSON.stringify(next)
    o.awake?.(next.devices.some(d => d.online))
    if (text === told) return
    told = text
    o.notify('phone:changed', next)
  }
  const once = <T>(work: () => Promise<T>) => { const next = busy.then(work, work); busy = next.catch(() => {}); return next }
  const stop = async () => { const old = server; server = undefined; devices.forget(); await old?.close() }
  const start = async () => {
    if (server) return
    const next = phoneServer({ ...o, devices, changed })
    for (const [channel, handler] of handlers) next.registry.handle(channel, handler)
    try { port = await next.listen(devices.port || phonePort, o.bind); devices.setPort(port); server = next; error = undefined }
    catch (e) { error = e instanceof Error ? e.message : String(e) }
  }
  // Codes and requests run out by themselves, and a laptop moves between networks.
  const timer = setInterval(() => { if (server) changed() }, 5000); timer.unref()
  return {
    collect: { handle: (channel, handler) => { handlers.set(channel, handler) } } satisfies Registry,
    broadcast: (channel: string, ...args: unknown[]) => server?.broadcast(channel, ...args),
    /** Before the computer opens another project. */
    settle: async () => server?.settle(),
    status, stop: () => { clearInterval(timer); return once(stop) },
    /** Only for the computer's own windows. */
    register({ handle }: Registry) {
      const act = (work: () => unknown) => async () => { await work(); changed(); return status() }
      handle('phone:status', status)
      handle('phone:enable', (_, on: boolean) => once(on === true ? start : stop).then(act(() => {})))
      handle('phone:renew', act(() => devices.renew()))
      handle('phone:choose', (_, address: string) => act(() => { chosen = String(address) })())
      handle('phone:answer', (_, id: string, allow: boolean) => act(() => { for (const old of devices.answer(String(id), allow === true, addresses())) server?.drop(old) })())
      handle('phone:remove', (_, id: string) => act(() => { devices.remove(String(id)); server?.drop(String(id)) })())
    },
  }
}
