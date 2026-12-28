/// <reference types="vite/client" />
import index from '../../../../docs/releases/index.json'
import { changelogIndex, notesBody, type ChangelogEntry } from '@core/updates'
import { newer } from '@core/macRelease'
import { AgentMarkdown } from '../agent/AgentMarkdown'
import { useT } from './i18n'

// Every release's notes are built into the app, so any build, a development one included, can show the whole history.
const files = import.meta.glob('../../../../docs/releases/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const notesOf = (version: string) => Object.entries(files).find(([path]) => path.endsWith('/' + version + '.md'))?.[1]?.trim()

/** Released versions with notes, newest first. */
export const bundledChangelog: ChangelogEntry[] = changelogIndex(index)
  .flatMap(entry => { const notes = notesOf(entry.version); return notes ? [{ ...entry, notes }] : [] })
  .sort((a, b) => newer(a.version, b.version) ? -1 : 1)

/** Versions as headed sections, or a single version's notes alone when there is nothing to tell apart. */
export function Changelog({ entries, current, headings = entries.length > 1 }: { entries: ChangelogEntry[]; current?: string; headings?: boolean }) {
  const t = useT()
  return <div className="changelog">
    {entries.map(entry => <div className="changelog-entry" key={entry.version}>
      {headings && <h4>
        <span>v{entry.version}</span>
        {entry.date && <time dateTime={entry.date}>{entry.date}</time>}
        {entry.version === current && <em>{t('当前版本')}</em>}
      </h4>}
      <AgentMarkdown text={notesBody(entry.notes)} />
    </div>)}
  </div>
}
