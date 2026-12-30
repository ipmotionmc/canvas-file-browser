import type { AgentReference } from '@core/agent'

export type SuggestionQuery = { kind: 'skill' | 'file'; from: number; to: number; value: string }

export function suggestionQuery(text: string, caret: number, end = caret): SuggestionQuery | undefined {
  if (caret !== end) return
  const before = text.slice(0, caret)
  // Restrict slash commands to a word boundary. Paths and pasted URLs stay ordinary prose.
  const slash = before.match(/(?:^|\s)\/([^\s/@，。！？]{0,64})$/u)
  if (slash) return { kind: 'skill', from: caret - slash[1].length - 1, to: caret, value: slash[1] }
  const mention = before.match(/@([^@\s「」，。！？、]{0,120})$/u)
  if (!mention || /[a-z0-9_.+/@-]$/i.test(before.slice(0, mention.index))) return
  return { kind: 'file', from: mention.index!, to: caret, value: mention[1] }
}

export function replaceSuggestion(text: string, query: SuggestionQuery, insert: string) {
  const head = text.slice(0, query.from) + insert
  return { text: head + text.slice(query.to), caret: head.length }
}

const byName = new Intl.Collator('zh-CN', { numeric: true }).compare
/** What a folder holds: everything below it when `deep`, otherwise its own entries, folders first and by name. Paths are as the system writes them. */
export function filesIn(files: AgentReference[], folder: string, deep = false) {
  const slash = folder.startsWith('/') ? '/' : '\\', start = folder.endsWith(slash) ? folder : folder + slash
  const found = files.filter((file) => file.path.startsWith(start) && (deep || !file.path.includes(slash, start.length)))
  return deep ? found : found.sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || byName(a.name, b.name))
}
/** The folder above, down to the one the list started in, which is undefined. */
export function folderAbove(folder: string, cwd: string) {
  const above = folder.slice(0, folder.lastIndexOf(folder.startsWith('/') ? '/' : '\\'))
  return above.length > cwd.length ? above : undefined
}

const normalize = (text: string) => text.normalize('NFC').toLowerCase()
export function matchFiles(files: AgentReference[], cwd: string, search: string, limit = 30) {
  // Keep BFS order within each rank. No sorting or metadata reads on each keystroke.
  const query = normalize(search)
  if (!query) return files.slice(0, limit)
  const ranks: AgentReference[][] = [[], [], [], []]
  for (const file of files) {
    const name = normalize(file.name)
    const rank =
      name === query
        ? 0
        : name.startsWith(query)
          ? 1
          : name.includes(query)
            ? 2
            : normalize(file.path.slice(cwd.length)).replaceAll('\\', '/').includes(query)
              ? 3
              : -1
    if (rank !== -1 && ranks[rank].length < limit) ranks[rank].push(file)
    if (ranks[0].length === limit) break
  }
  return ranks.flat().slice(0, limit)
}
