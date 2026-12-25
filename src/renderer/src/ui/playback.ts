/** What a video was doing when it left the screen: where it stopped, and the sound the viewer chose.
 * Positions are kept per file, so switching conversations or projects and coming back picks up where it was. */
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
interface Spot { t: number; d: number; at: number }
export interface Sound { volume: number; muted: boolean }

const POSITIONS = 'video-positions-v1', SOUND = 'video-sound-v1', LIMIT = 200
/** Closer than this to either end there is nothing to come back to. */
const EDGE = 2

function read(storage: StorageAccess, key: string): unknown {
  try { return JSON.parse(storage.getItem(key) || 'null') } catch { return null }
}
function spots(storage: StorageAccess): Record<string, Spot> {
  const all = read(storage, POSITIONS)
  if (!all || typeof all !== 'object' || Array.isArray(all)) return {}
  const valid: Record<string, Spot> = {}
  for (const [key, spot] of Object.entries(all as Record<string, Spot>))
    if (Number.isFinite(spot?.t) && Number.isFinite(spot?.d) && Number.isFinite(spot?.at)) valid[key] = spot
  return valid
}

/** Where to resume, or 0. A file replaced by one of another length starts over. */
export function savedPosition(storage: StorageAccess, key: string, duration: number) {
  const spot = spots(storage)[key]
  if (!spot || !Number.isFinite(duration) || Math.abs(spot.d - duration) > 0.5) return 0
  return spot.t > EDGE && spot.t < duration - EDGE ? spot.t : 0
}

export function savePosition(storage: StorageAccess, key: string, t: number, duration: number, now = Date.now()) {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(t)) return
  const all = spots(storage)
  if (t <= EDGE || t >= duration - EDGE) {
    if (!(key in all)) return
    delete all[key]
  } else all[key] = { t: Math.round(t * 100) / 100, d: duration, at: now }
  const keys = Object.keys(all)
  if (keys.length > LIMIT) for (const old of keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - LIMIT)) delete all[old]
  try { storage.setItem(POSITIONS, JSON.stringify(all)) } catch { /* Storage may be full or disabled. */ }
}

export function readSound(storage: StorageAccess): Sound {
  const saved = read(storage, SOUND) as Partial<Sound> | null
  const volume = Number(saved?.volume)
  return { volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1, muted: saved?.muted === true }
}

export function saveSound(storage: StorageAccess, sound: Sound) {
  try { storage.setItem(SOUND, JSON.stringify(sound)) } catch { /* Storage may be full or disabled. */ }
}

/** Videos opened in a conversation in this run. Coming back to that conversation shows the player again instead of the cover. */
export const openedVideos = new Set<string>()

export function clock(seconds: number) {
  if (!Number.isFinite(seconds)) return '–:––'
  const s = Math.max(0, Math.floor(seconds)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0')
}
