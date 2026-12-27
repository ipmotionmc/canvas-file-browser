import type { AgentReference } from '@core/agent'

/** The name a reference is mentioned by in the text. Two files with the same name are told apart by their path in the folder. */
function uniqueName(path: string, name: string, taken: Set<string>, prefix?: string) {
  const clean = (value: string) => value.replace(/[」\n]/g, '_').slice(-255)
  const plain = clean(name)
  if (!taken.has(plain)) return plain
  const inside = prefix && path.startsWith(prefix) ? path.slice(prefix.length + 1).replaceAll('\\', '/') : path
  return clean(inside)
}

/** Validate the whole selection before changing the current conversation's draft. */
export function mergeReferences(current: AgentReference[], files: AgentReference[], cwd?: string) {
  const paths = new Set(current.map(file => file.path))
  const names = new Set(current.map(file => file.name))
  const references = [...current]
  const prefix = cwd?.replace(/[/\\]+$/, '')
  for (const { path, name, kind } of files) {
    if (cwd && path !== cwd && !path.startsWith(prefix + '/') && !path.startsWith(prefix + '\\'))
      return { error: '「' + name + '」不在会话工作目录内，请切换到对应项目的会话' }
    if (paths.has(path)) continue
    paths.add(path)
    const unique = uniqueName(path, name, names, prefix)
    names.add(unique)
    references.push({ path, name: unique, kind })
  }
  if (references.length > 24) return { error: '一次最多引用 24 项，可先打组再引用文件夹' }
  return { references }
}
