import type { ConversationSummary } from '@core/cloud'
import type { AgentSession } from '@core/agent'
import { mediaReceipt } from '@core/media'

// This is a ranking only. Never use it as a source of accessible projects.
// Desktop keeps it across restarts, web keeps it in the current tab.
const orderKey = 'workbench-project-order.v1'
export function readProjectOrder(desktop: boolean): string[] {
  try {
    const paths: unknown = JSON.parse((desktop ? localStorage : sessionStorage).getItem(orderKey) ?? '[]')
    return Array.isArray(paths) ? paths.filter(p => typeof p === 'string' && p.length) : []
  } catch { return [] }
}

export function saveProjectOrder(desktop: boolean, paths: string[]) {
  try {
    const storage = desktop ? localStorage : sessionStorage
    const value = JSON.stringify(paths)
    if (storage.getItem(orderKey) !== value) storage.setItem(orderKey, value)
  } catch { /* Keep the in-memory order when storage is unavailable. */ }
}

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

export function forgetFolder(path: string) {
  try { localStorage.setItem('workbench-projects', JSON.stringify(recentFolders().filter(p => p !== path))) } catch { /* private storage */ }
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

type Thread = ConversationSummary & Partial<Pick<AgentSession, 'messages' | 'changes'>>
export type ThreadResult = ConversationSummary & { excerpt?: string }

// Scan only on an explicit search. Exclude command logs, provider metadata and skill instructions.
function matchConversation(session: Thread, needle: string) {
  function excerpt(value?: string) {
    if (!value) return
    const index = value.toLowerCase().indexOf(needle)
    if (index < 0) return
    const start = Math.max(0, index - 12)
    return (start ? '…' : '') + value.slice(start, index + needle.length + 48).replace(/\s+/g, ' ').trim()
  }
  const messages = session.messages ?? []
  let body: string | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'tool') {
      const file = excerpt(m.assemblyStep?.file?.name) ?? excerpt(m.browserStep?.file?.name) ?? excerpt(mediaReceipt(m)?.outputPath)
      if (file) return file
    } else if (!body && (m.role === 'user' || m.role === 'assistant')) {
      body = excerpt(m.text)
    }
    for (const file of m.references ?? []) {
      const name = excerpt(file.name)
      if (name) return name
    }
  }
  for (const file of session.changes ?? []) {
    const name = excerpt(file.name)
    if (name) return name
  }
  const snippet = body ?? excerpt(session.answer) ?? excerpt(session.preview)
  // Prefer a verified filename over the same name repeated in a Markdown URL.
  return snippet?.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) =>
    url.toLowerCase().includes(needle) && !label.toLowerCase().includes(needle) ? url : label
  ).replace(/\*\*|`+/g, '')
}

// Keep the workbench list independent of the menu's recently opened order.
// Search must never replace this full list with just the matching projects.
export function projectOrder(previous: string[], current: string | undefined, recent: string[], sessions: Thread[]) {
  const available = new Set([...recent, ...sessions.map(s => s.projectRoot)])
  if (current) available.add(current)
  const paths = previous.filter(path => available.delete(path))
  // The list may know of a new project a moment before it is the open one.
  for (const path of [recent[0], current]) if (path && available.delete(path)) paths.unshift(path)
  for (const path of available) if (path) paths.push(path)
  return paths.length === previous.length && paths.every((path,i) => path === previous[i]) ? previous : paths
}

export function projectGroups(sessions: Thread[], paths: string[], search: string) {
  const groups = new Map<string, ThreadResult[]>()
  for (const path of paths) if (path) groups.set(path, [])
  const needle = search.trim().toLowerCase()
  for (const session of sessions) {
    const path = session.projectRoot
    if (!path) continue
    if (!needle) {
      groups.get(path)!.push(session)
      continue
    }
    const excerpt = matchConversation(session, needle)
    if (excerpt || [path, session.title, session.activity, session.cwd].some(t => t?.toLowerCase().includes(needle)))
      groups.get(path)!.push(excerpt ? { ...session, excerpt } : session)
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
