import { changelogIndex, changelogRange, cleanNotes, type ChangelogEntry } from '../../core/updates'

// One Markdown file per version and an index with dates, uploaded beside the installers by changelog:publish.
export const changelogBase = 'https://oss.zqyd.setbug.com/bohu/changelog/'
const LIMIT = 32 * 1024

async function text(file: string, base: string) {
  const response = await fetch(new URL(file + '?t=' + Math.floor(Date.now() / 60_000), base), {
    signal: AbortSignal.timeout(10_000), redirect: 'error', cache: 'no-store', credentials: 'omit',
  })
  if (!response.ok) throw Error('Changelog unavailable')
  const body = await response.text()
  if (body.length > LIMIT) throw Error('Changelog too large')
  return body
}

/**
 * What changed in every version after the installed one up to the new one, newest first. The new version's
 * notes come from its signed manifest when it has them. Returns undefined when the changelog cannot be read:
 * the update itself never waits on it.
 */
export async function remoteChangelog(installed: string, next: string, signed?: string, base = changelogBase): Promise<ChangelogEntry[] | undefined> {
  try {
    const range = changelogRange(changelogIndex(JSON.parse(await text('index.json', base))), installed, next).slice(0, 20)
    const entries = await Promise.all(range.map(async entry => ({
      ...entry,
      notes: (entry.version === next && signed) || (await text(entry.version + '.md', base).then(cleanNotes, () => undefined)) || '',
    })))
    return entries.filter(entry => entry.notes)
  } catch { return undefined }
}
