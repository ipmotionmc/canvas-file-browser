import { networkInterfaces } from 'node:os'
import { privateAddress, type PhoneStatus } from '@core/phone'
import type { Broadcast, Registry } from '../host'
import { phoneDevices } from './devices'
import { phoneGuests } from './guests'
import { phoneServer, type PhoneServerOptions } from './server'

export const phonePort = 8799
/** This computer on its local networks. Real network cards come before the ones of virtual machines and tunnels. */
export function localAddresses(all = networkInterfaces()) {
  const virtual = /^(utun|bridge|vmnet|vnic|veth|docker|br-|virbr|vEthernet|VMware|VirtualBox|llw|awdl|Tailscale|ZeroTier)/i
  return Object.entries(all).flatMap(([name, list]) => (list ?? []).filter(a => a.family === 'IPv4' && !a.internal && privateAddress(a.address) && !a.address.startsWith('169.254.')).map(a => ({ address: a.address, rank: Number(virtual.test(name)) })))
    .sort((a, b) => a.rank - b.rank).map(a => a.address)
}

export interface PhoneAccessOptions extends Omit<PhoneServerOptions, 'devices' | 'guests' | 'phones' | 'changed'> {
  directory: string
  /** Tells the computer's own windows. */
  notify: Broadcast
  /** What the user is called here, until they choose a name for colleagues. */
  owner(): string
  /** Keeps the computer awake while a phone is using it. */
  awake?(on: boolean): void
  addresses?: () => string[]
  bind?: string
}
/** Phones are off until somebody turns them on, and off again the next time the application starts. What is shared with colleagues goes on until it is stopped. Handlers are collected
 * from the start, so turning it on later offers the same ones as the windows have. */
export function phoneAccess(o: PhoneAccessOptions) {
  const devices = phoneDevices(o.directory), guests = phoneGuests(o.directory), handlers = new Map<string, Parameters<Registry['handle']>[1]>()
  const addresses = o.addresses ?? localAddresses
  /** `phones`: the user's own may come in. The server also runs while only plugins are shared. */
  let phones = false, resumed = false, server: ReturnType<typeof phoneServer> | undefined, port = 0, chosen = '', error: string | undefined, busy: Promise<unknown> = Promise.resolve(), told = ''
  const status = (): PhoneStatus => {
    const all = server ? addresses() : [], address = all.includes(chosen) ? chosen : all[0]
    return { on: !!server && phones, owner: guests.owner || o.owner(), addresses: all, devices: devices.list(id => server?.online(id) ?? false), requests: server && phones ? devices.requests() : [], ...(error && { error }),
      shares: server ? guests.shares().map(({ plugin, code }) => ({ plugin, ...(address && { link: 'http://' + address + ':' + port + '/#join=' + code }) })) : [], guests: guests.list(id => server?.online('guest:' + id) ?? false), joins: server ? guests.requests() : [],
      ...(address && phones && { address: 'http://' + address + ':' + port, link: 'http://' + address + ':' + port + '/#pair=' + devices.code() }) }
  }
  const changed = () => {
    const next = status(), text = JSON.stringify(next)
    o.awake?.([...next.devices, ...next.guests].some(d => d.online))
    if (text === told) return
    told = text
    o.notify('phone:changed', next)
  }
  const once = <T>(work: () => Promise<T>) => { const next = busy.then(work, work); busy = next.catch(() => {}); return next }
  const stop = async () => { const old = server; server = undefined; devices.forget(); await old?.close() }
  /** Runs as long as somebody may come in. A plugin that is switched off or gone is no reason to listen. */
  const settle = async () => { if (phones || o.shared(guests.shares().map(s => s.plugin)).length) return start(); await stop() }
  const out = (plugin: string) => { for (const guest of guests.list(() => false)) if (guest.plugins.includes(plugin)) server?.drop('guest:' + guest.id) }
  const start = async () => {
    if (server) return
    const next = phoneServer({ ...o, devices, guests, phones: () => phones, changed })
    for (const [channel, handler] of handlers) next.registry.handle(channel, handler)
    try { port = await next.listen(devices.port || phonePort, o.bind); devices.setPort(port); server = next; error = undefined }
    catch (e) { error = e instanceof Error ? e.message : String(e) }
  }
  // Codes and requests run out by themselves, and a laptop moves between networks.
  const timer = setInterval(() => { if (server) changed() }, 5000); timer.unref()
  return {
    collect: { handle: (channel, handler) => { handlers.set(channel, handler) } } satisfies Registry,
    broadcast: (channel: string, ...args: unknown[]) => {
      server?.broadcast(channel, ...args)
      if (channel === 'plugins:changed' && resumed && guests.shares().length) void once(settle).then(changed)
    },
    /** Once plugins are known: what was shared before is there again. */
    resume: () => { resumed = true; return guests.shares().length ? once(settle).then(changed) : undefined },
    owner: () => guests.owner,
    /** A plugin was removed. Installed again, it is not shared until the user says so. */
    gone: (plugin: string) => { if (guests.shares().some(s => s.plugin === plugin)) void once(async () => { out(plugin); guests.unshare(plugin); await settle() }).then(changed) },
    /** Before the computer opens another project. */
    settle: async () => server?.settle(),
    status, stop: () => { clearInterval(timer); return once(stop) },
    /** Only for the computer's own windows. */
    register({ handle }: Registry) {
      const act = (work: () => unknown) => async () => { await work(); changed(); return status() }
      handle('phone:status', status)
      handle('phone:enable', (_, on: boolean) => once(async () => { phones = on === true; if (!phones) { devices.forget(); if (guests.shares().length) for (const d of devices.list(() => false)) server?.drop(d.id) } await settle(); if (!server) phones = false }).then(act(() => {})))
      handle('phone:share', (_, plugin: string, on: boolean) => once(async () => { if (on === true) guests.share(String(plugin)); else { out(String(plugin)); guests.unshare(String(plugin)) } await settle(); if (!server) guests.unshare(String(plugin)) }).then(act(() => {})))
      handle('phone:call', (_, name: string) => act(() => guests.call(name))())
      handle('phone:admit', (_, id: string, allow: boolean) => act(() => guests.answer(String(id), allow === true))())
      handle('phone:dismiss', (_, id: string, plugin?: string) => act(() => { server?.drop('guest:' + String(id)); guests.remove(String(id), typeof plugin === 'string' ? plugin : undefined) })())
      handle('phone:renew', act(() => devices.renew()))
      handle('phone:choose', (_, address: string) => act(() => { chosen = String(address) })())
      handle('phone:answer', (_, id: string, allow: boolean) => act(() => { for (const old of devices.answer(String(id), allow === true, addresses())) server?.drop(old) })())
      handle('phone:remove', (_, id: string) => act(() => { devices.remove(String(id)); server?.drop(String(id)) })())
    },
  }
}
