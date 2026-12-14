import type { AgentReference } from '@core/agent'

/** Validate the whole selection before changing the current conversation's draft. */
export function mergeReferences(current: AgentReference[], files: AgentReference[], cwd?: string) {
  const paths = new Set(current.map(file => file.path))
  const references = [...current]
  const prefix = cwd?.replace(/[/\\]+$/, '')
  for (const { path, name, kind } of files) {
    if (cwd && path !== cwd && !path.startsWith(prefix + '/') && !path.startsWith(prefix + '\\'))
      return { error: '「' + name + '」不在会话工作目录内，请切换到对应项目的会话' }
    if (paths.has(path)) continue
    paths.add(path)
    references.push({ path, name, kind })
  }
  if (references.length > 24) return { error: '一次最多引用 24 项，可先打组再引用文件夹' }
  return { references }
}
