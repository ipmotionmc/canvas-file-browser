import { newer, validVersion } from './macRelease'
export const CHECK_INTERVAL_MINUTES = 30
/** A download in bytes, and bytes per second over the last few seconds. */
export interface Download { progress: number; received: number; total: number; speed: number }
export interface UpdateState extends Partial<Download> {
  /** installing: the app is about to quit for the update it downloaded. */
  phase: 'development' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'installing' | 'full' | 'failed' | 'rollback'
  version: string
  next?: string
  /** What changed in `next`, from docs/releases/<version>.md. */
  notes?: string
  /** Every version after the installed one up to `next`, newest first, when the changelog could be read. */
  changelog?: ChangelogEntry[]
  checkedAt?: number
  automatic: boolean
}
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0), kb = (bytes: number) => String(Math.ceil(bytes / 1024))
/** "812 KB" or "52.3 MB". */
export const sizeText = (bytes: number) => bytes < 1024 * 1024 ? kb(bytes) + ' KB' : mb(bytes) + ' MB'
/** "52.3 / 121 MB", and "12.4 MB/s" once there is a speed to tell. */
export function downloadAmounts({ received = 0, total = 0, speed = 0 }: Partial<Download>) {
  return {
    size: total ? (total < 1024 * 1024 ? kb : mb)(received) + ' / ' + sizeText(total) : '',
    speed: !speed ? '' : speed < 1024 * 1024 ? Math.max(1, Math.round(speed / 1024)) + ' KB/s' : mb(speed) + ' MB/s',
    seconds: speed && total > received ? Math.ceil((total - received) / speed) : undefined,
  }
}
/** `relaunch` restarts into a downloaded update without asking again: the update window already asked. */
export type UpdateAction = 'check' | 'restart' | 'relaunch' | 'installer' | 'enable' | 'disable'

/** Notes travel inside the update manifest, which older clients fetch with a 32 KB limit. */
export const NOTES_LIMIT = 4000
export const validNotes = (notes: unknown): notes is string | undefined =>
  notes === undefined || (typeof notes === 'string' && notes.length <= NOTES_LIMIT)

/** The text of docs/releases/<version>.md, trimmed and checked, or undefined when it is empty. */
export function cleanNotes(text: string | undefined) {
  const notes = text?.replace(/\r\n?/g, '\n').trim()
  if (!notes) return undefined
  if (notes.length > NOTES_LIMIT) throw Error('Release notes are longer than ' + NOTES_LIMIT + ' characters')
  return notes
}
/** One item per line. A title line (#) is left out, list marks are dropped. */
export function noteItems(notes: string | undefined) {
  return (notes ?? '').split('\n')
    .filter(line => !/^\s*#/.test(line))
    .map(line => line.replace(/^\s*(?:[-*•]\s+|\d+(?:[.)]\s+|、\s*))/, '').trim())
    .filter(Boolean)
}

/**
 * Whether this launch is the first on a newer version, so its notes are shown once.
 * Without a record, only someone who used the app before (returning) is told; a new install is not.
 */
export function justUpdated(version: string, seen: string | null, returning: boolean) {
  return seen ? newer(version, seen) : returning
}

/** One released version: its date and what changed, as written in docs/releases/<version>.md. */
export interface ChangelogEntry { version: string; date?: string; notes: string }

/** docs/releases/index.json: every released version with its date, in any order. */
export function changelogIndex(value: unknown): { version: string; date?: string }[] {
  if (!Array.isArray(value)) throw Error('Invalid changelog index')
  return value.map(item => {
    const version = typeof item === 'string' ? item : item?.version
    const date = typeof item === 'object' ? item?.date : undefined
    if (!validVersion(version) || (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date))) throw Error('Invalid changelog index')
    return { version, ...(date && { date }) }
  })
}

/** Versions after `from` up to and including `to`, newest first: what someone skipping versions gets. */
export function changelogRange<T extends { version: string }>(entries: T[], from: string | null, to: string) {
  return entries
    .filter(entry => (!from || newer(entry.version, from)) && !newer(entry.version, to))
    .sort((a, b) => newer(a.version, b.version) ? -1 : newer(b.version, a.version) ? 1 : 0)
}

/** The notes without their title line, for showing under a heading of our own. */
export const notesBody = (notes: string) => notes.replace(/^\s*#[^\n]*\n+/, '').trim()
