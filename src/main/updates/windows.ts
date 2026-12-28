import * as fs from 'node:fs'
import { join } from 'node:path'
import { newer, validVersion } from '../../core/macRelease'
import { validNotes } from '../../core/updates'

// The website's windows-release.json. An installed app verifies its signature and installs by itself (windowsInstaller.ts);
// a release without one still only tells people about the new version and opens the download page.
export const site = 'https://www.shinghan.com/canvas/'
export const windowsRelease = site + 'windows-release.json'
export const windowsDownload = site + 'download/'

export interface Latest { version: string; notes?: string }

/** The website's release file, read as data: only a newer version and its notes are taken from it, never a URL. */
export function latest(value: unknown, installed: string): Latest | undefined {
  if (!value || typeof value !== 'object') throw Error('Missing release')
  const { version, notes } = value as Record<string, unknown>
  if (!validVersion(version) || !validNotes(notes)) throw Error('Invalid release')
  return newer(version, installed) ? { version, ...(notes && { notes }) } : undefined
}

/** Whether to check by itself, kept beside the Mac updater's state. */
export function windowsPreferences(root: string) {
  const path = join(root, 'windows.json')
  let automatic = true
  try { automatic = JSON.parse(fs.readFileSync(path, 'utf8'))?.automatic !== false } catch { /* Checks by default. */ }
  return {
    get automatic() { return automatic },
    setAutomatic(value: boolean) {
      automatic = value
      fs.mkdirSync(root, { recursive: true })
      fs.writeFileSync(path, JSON.stringify({ automatic }))
    },
  }
}
