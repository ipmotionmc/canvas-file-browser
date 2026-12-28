import { newer } from './macRelease'
export const CHECK_INTERVAL_MINUTES = 30
export interface UpdateState {
  phase: 'development' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'full' | 'failed' | 'rollback'
  version: string
  next?: string
  /** What changed in `next`, from docs/releases/<version>.md. */
  notes?: string
  progress?: number
  checkedAt?: number
  automatic: boolean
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
