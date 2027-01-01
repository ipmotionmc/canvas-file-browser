import type { Entry } from './types'

/** Something published with a link: a page, a film, pictures. */
export interface Work {
  id: string; title: string; url: string
  bytes: number; files: number
  /** Counts the updates, from 1. */
  version: number
  createdAt: number; updatedAt: number
  /** Why an operator took it offline. */
  disabled?: string
  /** Where it came from on this computer, when it was published here. */
  path?: string
  /** The file or folder is not there any more, so it cannot be updated. */
  gone?: boolean
}
/** In bytes. */
export interface WorkUsage { used: number; limit: number; fileLimit: number }
export interface WorkList { works: Work[]; usage: WorkUsage }
export interface Published { work: Work; usage: WorkUsage; /** An earlier link now shows this. */ updated: boolean; /** A page that was not built yet: the link lists its files. */ sources?: boolean }
export interface WorkProgress { path: string; sent: number; total: number }

/** Drafts of a generation and folders that a plugin opens as one thing are of no use outside the client. */
export const canPublish = (entry: Entry | null | undefined) => !!entry && !entry.seed && !entry.plugin
export const isPage = (entry: Pick<Entry, 'kind' | 'name'> | null | undefined) => entry?.kind === 'file' && /\.html?$/i.test(entry.name)

export function sizeText(bytes: number) {
  if (bytes >= 1 << 30) return (bytes / (1 << 30)).toFixed(2).replace(/\.?0+$/, '') + ' GB'
  if (bytes >= 1 << 20) return (bytes / (1 << 20)).toFixed(1).replace(/\.0$/, '') + ' MB'
  return Math.ceil(bytes / 1024) + ' KB'
}
