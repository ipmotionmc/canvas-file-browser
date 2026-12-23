import { toolDetail } from './toolDetail'

const titles: Record<string, string> = {
  Bash: '运行命令', Write: '修改文件', Edit: '修改文件', MultiEdit: '修改文件', NotebookEdit: '修改文件',
  Read: '读取文件', Grep: '搜索文件', Glob: '搜索文件', WebSearch: '搜索网页', WebFetch: '读取网页',
  TodoWrite: '更新计划', Task: '子任务', Agent: '子任务',
}
const hosted = (name: string) => name.startsWith('mcp__canvas_media__')

/** Same wording as Codex steps. Hosted media tools keep their name, which the timeline recognizes. */
export function claudeToolTitle(name: string) {
  if (hosted(name)) return name
  const mcp = name.match(/^mcp__(.+?)__(.+)$/)
  return mcp ? mcp[1] + ' / ' + mcp[2] : titles[name] ?? name
}

const lines = (mark: string, text: unknown) => String(text ?? '').split('\n').map(line => mark + line).join('\n')
export function claudeToolInput(name: string, input: any): string {
  if (hosted(name)) return ''
  if (name === 'Bash' && input?.command) return String(input.command)
  const path = input?.file_path ?? input?.notebook_path
  if (path) {
    if (name === 'Edit') return [path, lines('-', input.old_string), lines('+', input.new_string)].join('\n')
    if (name === 'Write') return path + '\n' + lines('+', input.content)
    if (name === 'Read') return String(path)
  }
  return JSON.stringify(input ?? {}, null, 2)
}

export function claudeToolOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content)
  if (content.every(item => item?.type === 'text')) return content.map(item => item.text).join('\n')
  return toolDetail({ content })
}

/**
 * A tool Claude Code asks about. When the user turns on auto-approval, it covers
 * every tool, not only commands: a command can already read, write and fetch
 * anything these tools can. Questions to the user are not approvals and still wait.
 */
export function claudeApproval(name: string, input: unknown) {
  return {
    kind: 'approval' as const,
    autoEligible: true,
    title: `Claude Code 请求使用 ${name}`,
    detail: JSON.stringify(input, null, 2).slice(0, 30000),
  }
}
