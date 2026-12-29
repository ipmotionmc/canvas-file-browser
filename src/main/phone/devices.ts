import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import * as fs from 'node:fs'
import { join } from 'node:path'
import type { PhoneDevice, PhoneRequest } from '@core/phone'

const digest = (text: string) => createHash('sha256').update(text).digest()
const network = (address: string) => address.split('.').slice(0, 3).join('.')
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))
/** How long a code can be scanned, a scanned one waits for its answer, and a phone that stayed away is remembered. */
export const codeMinutes = 5, answerMinutes = 2, rememberDays = 90

interface Saved { id: string; name: string; hash: string; address: string; addedAt: number; seenAt: number }
type Pending = PhoneRequest & { until: number; at: string; replaces?: string; token?: string; denied?: boolean }

/** Who may come in. A phone proves itself with a random secret; only its hash is kept, in a file of this user. */
export function phoneDevices(directory: string, now: () => number = Date.now) {
  const file = join(directory, 'phones.json')
  let port = 0, devices: Saved[] = []
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Number.isInteger(saved.port) && saved.port > 1023 && saved.port < 65536) port = saved.port
    devices = (saved.devices as Saved[]).filter(d => typeof d.id === 'string' && /^[a-f0-9]{64}$/.test(d.hash) && now() - d.seenAt < rememberDays * 864e5)
  } catch { /* Nobody yet. */ }
  const save = () => {
    fs.mkdirSync(directory, { recursive: true })
    const temp = file + '.' + randomUUID() + '.tmp'
    fs.writeFileSync(temp, JSON.stringify({ port, devices }), { mode: 0o600 })
    fs.renameSync(temp, file)
  }
  let code = '', codeUntil = 0
  const pending = new Map<string, Pending>()
  const tidy = () => { for (const [id, p] of pending) if (now() > p.until) pending.delete(id) }
  return {
    get port() { return port },
    setPort(value: number) { if (value !== port) { port = value; save() } },
    /** A code works once. Asking again before it was used or expired returns the same one. */
    code() {
      if (!code || now() > codeUntil) { code = randomBytes(16).toString('hex'); codeUntil = now() + codeMinutes * 60_000 }
      return code
    },
    renew() { code = ''; return this.code() },
    /** Nothing that was scanned or is waiting survives turning access off. */
    forget() { code = ''; pending.clear() },
    /** `at` is the computer's address the phone came to, `before` the device it was let in as already. */
    ask(given: unknown, name: string, address: string, at = '', before?: string): Pending | undefined {
      tidy()
      if (typeof given !== 'string' || !code || now() > codeUntil || !same(given, code) || pending.size >= 5) return
      code = ''
      const taken = new Set([...pending.values()].map(p => p.number))
      let number: string
      do number = String(randomInt(1000, 10000)); while (taken.has(number))
      const request: Pending = { id: randomBytes(24).toString('hex'), name, number, address, at, ...(before && { replaces: before }), until: now() + answerMinutes * 60_000 }
      pending.set(request.id, request)
      return request
    },
    requests(): PhoneRequest[] { tidy(); return [...pending.values()].filter(p => !p.token && !p.denied).map(({ id, name, number, address }) => ({ id, name, number, address })) },
    /** Gives back the earlier records of this phone, which the new one takes the place of. */
    answer(id: string, allow: boolean, addresses: string[] = []) {
      tidy()
      const request = pending.get(id)
      if (!request || request.token || request.denied) return []
      if (!allow) { request.denied = true; return [] }
      request.token = randomBytes(32).toString('hex')
      // The router gave the computer another address, so the pass this phone has does not reach it any more.
      const moved = (d: Saved) => d.name === request.name && d.address !== request.at && network(d.address) === network(request.at) && !addresses.includes(d.address)
      const old = devices.filter(d => d.id === request.replaces || moved(d))
      devices = devices.filter(d => !old.includes(d))
      devices.push({ id: randomUUID(), name: request.name, address: request.at, hash: digest(request.token).toString('hex'), addedAt: now(), seenAt: now() })
      save()
      return old.map(d => d.id)
    },
    /** What the waiting phone learns. The secret is handed out once. */
    collect(id: string): { state: 'waiting' | 'denied' | 'gone' } | { state: 'allowed'; token: string } {
      tidy()
      const request = pending.get(id)
      if (!request) return { state: 'gone' }
      if (request.denied) { pending.delete(id); return { state: 'denied' } }
      if (!request.token) return { state: 'waiting' }
      pending.delete(id)
      return { state: 'allowed', token: request.token }
    },
    find(token: string | undefined): string | undefined {
      if (!token || !/^[a-f0-9]{64}$/.test(token)) return
      const given = digest(token), device = devices.find(d => timingSafeEqual(Buffer.from(d.hash, 'hex'), given))
      if (!device || now() - device.seenAt > rememberDays * 864e5) return
      // Written now and then, not on every picture.
      if (now() - device.seenAt > 600_000) { device.seenAt = now(); save() }
      return device.id
    },
    remove(id: string) { const kept = devices.filter(d => d.id !== id); if (kept.length !== devices.length) { devices = kept; save() } },
    list(online: (id: string) => boolean): PhoneDevice[] {
      return devices.map(({ id, name, address, addedAt, seenAt }) => ({ id, name, address, addedAt, seenAt, online: online(id) })).sort((a, b) => Number(b.online) - Number(a.online) || b.seenAt - a.seenAt)
    },
  }
}
export type PhoneDevices = ReturnType<typeof phoneDevices>
