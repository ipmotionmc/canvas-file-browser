import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import * as fs from 'node:fs'
import { join } from 'node:path'
import type { GuestRequest, PhoneGuest } from '@core/phone'
import { answerMinutes, rememberDays } from './devices'

const digest = (text: string) => createHash('sha256').update(text).digest()
interface Saved { id: string; name: string; hash: string; plugins: string[]; addedAt: number; seenAt: number }
type Pending = GuestRequest & { until: number; before?: string; token?: string; denied?: boolean }
/** What a colleague may be called. It is shown next to what they changed. */
export const guestName = (name: unknown) => typeof name === 'string' ? name.normalize().replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 20) : ''

/**
 * Colleagues, each let in to some plugins and nothing else. They are kept apart from the user's own phones, in a file of
 * their own: whatever reads the other file must never take one of these for a phone.
 */
export function phoneGuests(directory: string, now: () => number = Date.now) {
  const file = join(directory, 'guests.json')
  /** What is shared, and the code in each link. A code only lets somebody ask. It stays the same, so a link that was sent goes on working. */
  const shares = new Map<string, string>(), pending = new Map<string, Pending>()
  let guests: Saved[] = [], owner = ''
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    owner = guestName(saved.owner)
    for (const [plugin, code] of Object.entries(saved.shares ?? {})) if (typeof code === 'string' && /^[a-f0-9]{32}$/.test(code)) shares.set(plugin, code)
    guests = (saved.guests as Saved[]).filter(g => /^[a-f0-9-]{36}$/.test(g.id) && guestName(g.name) && /^[a-f0-9]{64}$/.test(g.hash) && Array.isArray(g.plugins) && now() - g.seenAt < rememberDays * 864e5)
  } catch { /* Nobody yet. */ }
  const save = () => {
    fs.mkdirSync(directory, { recursive: true })
    const temp = file + '.' + randomUUID() + '.tmp'
    fs.writeFileSync(temp, JSON.stringify({ ...(owner && { owner }), shares: Object.fromEntries(shares), guests }), { mode: 0o600 })
    fs.renameSync(temp, file)
  }
  const tidy = () => { for (const [id, p] of pending) if (now() > p.until) pending.delete(id) }
  return {
    /** What colleagues know the user as. Empty until they chose something. */
    get owner() { return owner },
    call(name: unknown) { owner = guestName(name); save() },
    share(plugin: string) { if (!shares.has(plugin)) { shares.set(plugin, randomBytes(16).toString('hex')); save() } },
    unshare(plugin: string) { if (shares.delete(plugin)) save(); for (const [id, p] of pending) if (p.plugin === plugin) pending.delete(id) },
    shares: () => [...shares].map(([plugin, code]) => ({ plugin, code })),
    ask(given: unknown, name: unknown, address: string, before?: string): Pending | undefined {
      tidy()
      const plugin = typeof given === 'string' ? [...shares].find(([, code]) => timingSafeEqual(digest(code), digest(given)))?.[0] : undefined, called = guestName(name)
      if (!plugin || !called || pending.size >= 10 || [...pending.values()].filter(p => p.address === address).length >= 3) return
      const taken = new Set([...pending.values()].map(p => p.number))
      let number: string
      do number = String(randomInt(1000, 10000)); while (taken.has(number))
      const request: Pending = { id: randomBytes(24).toString('hex'), name: called, plugin, number, address, ...(before && { before }), until: now() + answerMinutes * 60_000 }
      pending.set(request.id, request)
      return request
    },
    requests(): GuestRequest[] { tidy(); return [...pending.values()].filter(p => !p.token && !p.denied).map(({ id, name, plugin, number, address }) => ({ id, name, plugin, number, address })) },
    /** Somebody who is known already stays the same person, with one plugin more. */
    answer(id: string, allow: boolean) {
      tidy()
      const request = pending.get(id)
      if (!request || request.token || request.denied) return
      if (!allow) { request.denied = true; return }
      request.token = randomBytes(32).toString('hex')
      const known = guests.find(g => g.id === request.before), at = now()
      guests = [...guests.filter(g => g !== known), { id: known?.id ?? randomUUID(), name: request.name, hash: digest(request.token).toString('hex'), plugins: [...new Set([...known?.plugins ?? [], request.plugin])], addedAt: known?.addedAt ?? at, seenAt: at }]
      save()
    },
    /** What the waiting browser learns. The secret is handed out once. */
    collect(id: string): { state: 'waiting' | 'denied' | 'gone' } | { state: 'allowed'; token: string } {
      tidy()
      const request = pending.get(id)
      if (!request) return { state: 'gone' }
      if (request.denied) { pending.delete(id); return { state: 'denied' } }
      if (!request.token) return { state: 'waiting' }
      pending.delete(id)
      return { state: 'allowed', token: request.token }
    },
    /** `plugins` are the ones that are shared right now, which may be none. */
    find(token: string | undefined): { id: string; name: string; plugins: string[] } | undefined {
      if (!token || !/^[a-f0-9]{64}$/.test(token)) return
      const given = digest(token), guest = guests.find(g => timingSafeEqual(Buffer.from(g.hash, 'hex'), given))
      if (!guest || now() - guest.seenAt > rememberDays * 864e5) return
      if (now() - guest.seenAt > 600_000) { guest.seenAt = now(); save() }
      return { id: guest.id, name: guest.name, plugins: guest.plugins.filter(p => shares.has(p)) }
    },
    known(id: string) { const guest = guests.find(g => g.id === id); return guest && { id, name: guest.name, plugins: guest.plugins.filter(p => shares.has(p)) } },
    /** From one plugin, or from everything. */
    remove(id: string, plugin?: string) {
      guests = guests.flatMap(g => g.id !== id ? [g] : plugin && g.plugins.some(p => p !== plugin) ? [{ ...g, plugins: g.plugins.filter(p => p !== plugin) }] : [])
      save()
    },
    list(online: (id: string) => boolean): PhoneGuest[] { return guests.map(({ id, name, plugins, addedAt, seenAt }) => ({ id, name, plugins, addedAt, seenAt, online: online(id) })).sort((a, b) => Number(b.online) - Number(a.online) || b.seenAt - a.seenAt) },
  }
}
export type PhoneGuests = ReturnType<typeof phoneGuests>
