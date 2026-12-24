import type { AgentMessage, ToolStep } from './agent'

export const baseName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

function unquote(text: string) {
  const quote = text[0]
  if (text.length < 2 || (quote !== '"' && quote !== "'") || !text.endsWith(quote)) return text
  const inner = text.slice(1, -1)
  return quote === '"' ? inner.replace(/\\(["\\$`])/g, '$1') : inner.replace(/'"'"'|'\\''/g, "'")
}

/** The command inside `/bin/zsh -lc "…"`, without a leading `cd dir &&`. */
export function plainCommand(command: string) {
  let text = command.trim()
  const shell = text.match(/^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+([\s\S]+)$/)
  if (shell) text = unquote(shell[1].trim())
  return text.replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/, '').trim()
}

/** Shell words of a simple command. Undefined when it needs a real shell to read. */
function words(command: string) {
  if (/[|<>`;\n]|\$\(/.test(command.replace(/'[^']*'|"[^"]*"/g, ''))) return
  const result: string[] = []
  for (const match of command.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g))
    result.push(match[1] ?? match[2]?.replace(/\\(.)/g, '$1') ?? match[3])
  return result
}

const READERS = new Set(['cat', 'head', 'tail', 'nl', 'less', 'bat'])
type Part = { kind: 'read'; files: string[] } | { kind: 'list'; path: string } | { kind: 'search'; query: string; path?: string }

function part(command: string): Part | undefined {
  const argv = words(command)
  if (!argv?.length) return
  const [name, ...args] = argv
  const plain = args.filter(arg => !arg.startsWith('-') && !/^\d+$/.test(arg))
  if (READERS.has(name) && plain.length) return { kind: 'read', files: plain }
  if (name === 'sed' && args.includes('-n') && plain.length > 1) return { kind: 'read', files: plain.slice(1) }
  if (name === 'ls' || name === 'tree') return { kind: 'list', path: plain[0] ?? '.' }
  if (name === 'find' && !args.includes('-exec') && !args.includes('-delete')) return { kind: 'list', path: plain[0] ?? '.' }
  if ((name === 'rg' || name === 'grep') && plain.length) return { kind: 'search', query: plain[0], path: plain[1] }
}

/** Describes a command from its text alone, for agents that report nothing else. */
export function commandStep(command: string): ToolStep {
  const plain = plainCommand(command)
  const parts = plain.split(/\s*&&\s*/).map(part)
  if (parts.length && parts.every(p => p?.kind === 'read'))
    return { kind: 'read', targets: parts.flatMap(p => (p as Extract<Part, { kind: 'read' }>).files), command: plain }
  const [only] = parts
  if (parts.length === 1 && only?.kind === 'list') return { kind: 'list', targets: [only.path], command: plain }
  if (parts.length === 1 && only?.kind === 'search') return { kind: 'search', targets: [only.query, ...(only.path ? [only.path] : [])], command: plain }
  return { kind: 'command', command: plain }
}

/** Codex parses each command itself and says which files it reads, lists or searches. */
export function codexCommandStep(command: string, actions: unknown, exitCode?: unknown): ToolStep {
  const list = Array.isArray(actions) ? actions.filter(a => a && typeof a === 'object') : []
  const typed = list.map(a => plainCommand(String(a.command ?? ''))).filter(Boolean)
  const plain = typed.length ? typed.join(' && ') : plainCommand(command)
  const base: ToolStep = { kind: 'command', command: plain, ...(typeof exitCode === 'number' && { exitCode }) }
  const text = (value: unknown) => typeof value === 'string' && value ? [value] : []
  if (list.length && list.every(a => a.type === 'read'))
    return { ...base, kind: 'read', targets: list.flatMap(a => text(a.path ?? a.name)) }
  const [only] = list
  if (list.length === 1 && only.type === 'listFiles') return { ...base, kind: 'list', targets: text(only.path ?? '.') }
  if (list.length === 1 && only.type === 'search') return { ...base, kind: 'search', targets: [...text(only.query), ...text(only.path)] }
  return base
}

const pick = (input: any, keys: string[]) => {
  for (const key of keys) {
    const value = input?.[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
    if (Array.isArray(value) && typeof value[0]?.q === 'string') return value[0].q
  }
}

/** Hosted tools that read the web or a video. Anything else keeps its own name. */
export function appToolStep(tool: string, input: unknown): ToolStep | undefined {
  if (/web_run|web_search|search_query/i.test(tool)) {
    const query = pick(input, ['query', 'q', 'search_query', 'queries'])
    return { kind: 'web', targets: query ? [query] : [] }
  }
  if (/^video_understanding\./.test(tool)) {
    const file = pick(input, ['path', 'file', 'video', 'video_path', 'file_path', 'url'])
    return { kind: 'video', targets: file ? [file] : [] }
  }
}

/** Claude Code's own tools, from their input. */
export function claudeStep(name: string, input: any): ToolStep | undefined {
  const path = input?.file_path ?? input?.notebook_path
  if (name === 'Bash' && typeof input?.command === 'string') return commandStep(input.command)
  if (name === 'Read' && path) return { kind: 'read', targets: [path] }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name) && path) return { kind: 'edit', targets: [path] }
  if (name === 'Grep' && input?.pattern) return { kind: 'search', targets: [input.pattern, ...(input.path ? [input.path] : [])] }
  if (name === 'Glob' && input?.pattern) return { kind: 'list', targets: [input.pattern] }
  if (name === 'WebSearch' && input?.query) return { kind: 'web', targets: [input.query] }
  if (name === 'WebFetch' && input?.url) return { kind: 'fetch', targets: [input.url] }
}

function leadingJson(text: string) {
  const end = text.indexOf('\n}')
  if (!text.startsWith('{') || end < 0) return
  try { return JSON.parse(text.slice(0, end + 2)) } catch { return }
}

/** What a step did. Steps saved before agents reported it are read from their text. */
export function describeStep(message: AgentMessage): ToolStep | undefined {
  if (message.step) return message.step
  const text = message.text ?? ''
  const newline = text.indexOf('\n')
  const first = newline < 0 ? text : text.slice(0, newline)
  const outputAt = newline < 0 ? undefined : newline + 1
  switch (message.title) {
    case '运行命令': return first ? { ...commandStep(first), outputAt } : undefined
    case '读取文件': return first ? { kind: 'read', targets: [first], outputAt } : undefined
    case '修改文件': return first ? { kind: 'edit', targets: [first] } : undefined
    case '查看图片': return first ? { kind: 'image', targets: [first] } : undefined
    case '搜索文件': case '搜索网页': case '读取网页': {
      const input = leadingJson(text)
      if (message.title === '搜索网页') return { kind: 'web', targets: input?.query ? [input.query] : [] }
      if (message.title === '读取网页') return { kind: 'fetch', targets: input?.url ? [input.url] : [] }
      return input?.pattern ? { kind: 'search', targets: [input.pattern] } : undefined
    }
  }
  const app = message.title?.match(/^codex_apps \/ (.+)$/)
  if (app) return appToolStep(app[1], undefined)
}

/** Steps of one kind in a row read as one line: "读取 5 个文件". */
const MERGES = new Set<ToolStep['kind']>(['read', 'image', 'list', 'search', 'web', 'fetch', 'video'])
export type StepRow =
  | { id: string; messages: [AgentMessage]; step?: ToolStep }
  | { id: string; messages: AgentMessage[]; step: ToolStep; merged: true }

export function stepRows(tools: AgentMessage[]): StepRow[] {
  const rows: StepRow[] = []
  for (const message of tools) {
    const step = describeStep(message)
    const last = rows.at(-1)
    const prev = last && last.messages.at(-1)!
    if (step && MERGES.has(step.kind) && message.state === 'completed' && last?.step?.kind === step.kind && prev?.state === 'completed') {
      const targets = [...(last.step.targets ?? []), ...(step.targets ?? [])]
      rows[rows.length - 1] = { id: last.id, messages: [...last.messages, message], step: { kind: step.kind, targets }, merged: true }
    } else rows.push({ id: message.id, messages: [message], step })
  }
  return rows
}

/** How many of each kind a run of steps did, in order of first appearance. */
export function stepCounts(tools: AgentMessage[], name: (message: AgentMessage) => string = m => m.title || '工具调用') {
  const counts = new Map<string, number>()
  for (const message of tools) {
    const step = describeStep(message)
    const key = step?.kind ?? name(message)
    const n = step?.kind === 'read' || step?.kind === 'edit' || step?.kind === 'image' ? Math.max(1, step.targets?.length ?? 1) : 1
    counts.set(key, (counts.get(key) ?? 0) + n)
  }
  return [...counts]
}

/** A short line for the running indicator: "正在读取 01.md". */
export function stepActivity(step: ToolStep | undefined, cwd: string) {
  if (!step) return
  const target = (i = 0) => shortPath(step.targets?.[i] ?? '', cwd)
  const many = (step.targets?.length ?? 0) > 1 ? ` 等 ${step.targets!.length} 个` : ''
  const line = ({
    read: `正在读取 ${target()}${many}`,
    list: `正在查看目录 ${target()}`,
    search: `正在搜索 “${step.targets?.[0] ?? ''}”`,
    command: `正在运行 ${step.command?.split('\n')[0] ?? ''}`,
    edit: `正在修改 ${target()}${many}`,
    image: `正在查看 ${target()}`,
    web: step.targets?.[0] ? `正在搜索网页 “${step.targets[0]}”` : '正在搜索网页',
    fetch: `正在读取网页 ${step.targets?.[0] ?? ''}`,
    video: `正在查看视频 ${target()}`,
  } as Record<ToolStep['kind'], string>)[step.kind]
  return line.length > 80 ? line.slice(0, 79) + '…' : line
}

/** A path inside the working directory reads relative to it; a file outside it reads as its name. */
export function shortPath(path: string, cwd: string) {
  const root = cwd.replace(/[\\/]+$/, '')
  if (root && (path.startsWith(root + '/') || path.startsWith(root + '\\'))) return path.slice(root.length + 1).replaceAll('\\', '/')
  if (path === root) return '.'
  return /^(?:\/|[a-z]:[\\/])/i.test(path) ? baseName(path) : path
}

/** The model's thinking summary as one line: its bold heading, else its first sentence. */
export function thoughtHeadline(text: string) {
  const bold = text.match(/^\s*\*\*(.+?)\*\*/)
  const line = (bold?.[1] ?? text.trim().split('\n')[0]).trim()
  return line.length > 80 ? line.slice(0, 79) + '…' : line
}
