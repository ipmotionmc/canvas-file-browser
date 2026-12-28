import { create } from 'zustand'
import type { BohuGrant } from '@core/bohuAccount'

// The site marks a gift read when its account center shows it. The client keeps its own record, so a gift
// is announced once and stays marked new until its list has been opened here or on the website.
const SEEN = 'bohu.gifts.seen', ANNOUNCED = 'bohu.gifts.announced'
const load = (key: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]')) } catch { return new Set<string>() } }
const save = (key: string, ids: Set<string>) => { try { localStorage.setItem(key, JSON.stringify([...ids].slice(-300))) } catch { /* Shown again next time. */ } }

export const useGiftsSeen = create<{ seen: Set<string> }>(() => ({ seen: load(SEEN) }))

/** Gifts not yet looked at: received, unread on the website and not opened in the client. */
export const freshGrants = (grants: BohuGrant[] | undefined, seen: Set<string>) =>
  (grants ?? []).filter(g => g.amount > 0 && !g.read && !seen.has(g.id))

export function markSeen(grants: BohuGrant[]) {
  const seen = new Set(useGiftsSeen.getState().seen)
  const before = seen.size
  for (const g of grants) seen.add(g.id)
  if (seen.size === before) return
  save(SEEN, seen)
  useGiftsSeen.setState({ seen })
}

/** The gifts to announce now; each one only once, ever. */
export function toAnnounce(grants: BohuGrant[]) {
  const announced = load(ANNOUNCED)
  const next = grants.filter(g => !announced.has(g.id))
  if (next.length) { for (const g of next) announced.add(g.id); save(ANNOUNCED, announced) }
  return next
}
