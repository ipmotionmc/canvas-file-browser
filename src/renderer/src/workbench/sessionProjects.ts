import type { ConversationSummary } from '@core/cloud'
import type { AgentSession } from '@core/agent'

export function recentFolders(): string[] {
  try {
    const paths = JSON.parse(localStorage.getItem('workbench-projects') ?? '[]')
    return Array.isArray(paths) ? paths.filter(p => typeof p === 'string' && p.length) : []
  } catch { return [] }
}

export function rememberFolder(path: string) {
  const paths = [...new Set([path, ...recentFolders()])].slice(0, 10)
  try { localStorage.setItem('workbench-projects', JSON.stringify(paths)) } catch { /* private storage */ }
  return paths
}

// A working directory can be a subfolder. Infer only for legacy sessions with no explicit owner.
export function sessionProject(session: Pick<AgentSession, 'cwd' | 'projectRoot'>, roots: string[]) {
  if (session.projectRoot) return session.projectRoot
  const cwd = session.cwd
  const windows = cwd.includes('\\')
  const normalize = (path: string) => windows ? path.replaceAll('\\', '/').toLowerCase() : path
  const directory = normalize(cwd)
  let best = ''
  for (const path of roots) {
    const prefix = normalize(path).replace(/\/+$/, '') + '/'
    if (path.length > best.length && (directory === normalize(path) || directory.startsWith(prefix))) best = path
  }
  return best || cwd
}

export function projectGroups(sessions: ConversationSummary[], current: string | undefined, recent: string[], search: string) {
  const paths = new Set([current, ...recent, ...sessions.map(s => s.projectRoot)])
  const groups = new Map<string, ConversationSummary[]>()
  for (const path of paths) if (path) groups.set(path, [])
  const needle = search.trim().toLowerCase()
  for (const session of sessions) {
    const path = session.projectRoot
    if (!path) continue
    if (!needle || [path, session.title, session.preview, session.activity, session.answer, session.cwd].some(t => t?.toLowerCase().includes(needle)))
      groups.get(path)!.push(session)
  }
  const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) || path
  const names = new Set<string>(), duplicates = new Set<string>()
  for (const path of groups.keys()) {
    const name = basename(path)
    if (names.has(name)) duplicates.add(name)
    names.add(name)
  }
  return Array.from(groups, ([path, rows]) => ({
    path, name: basename(path), rows: rows.sort((a,b) => b.updatedAt - a.updatedAt),
    parent: duplicates.has(basename(path)) ? path.slice(0, -basename(path).length).replace(/[\\/]$/, '') || '/' : '',
  })).filter(group => !needle || group.rows.length || group.path.toLowerCase().includes(needle))
}
