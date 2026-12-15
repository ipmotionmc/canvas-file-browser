import type { Entry } from '@core/types'

export const tabActions = {
  close: '关闭标签页',
  others: '关闭其他文件标签页',
  right: '关闭右侧标签页',
  left: '关闭左侧标签页',
  all: '关闭所有文件标签页',
}
export type TabAction = keyof typeof tabActions

/** Addresses are captured when the menu opens. A changed project or a new
 * tab appearing behind the native menu must never be part of a stale action. */
export function tabTargets(tabs: Entry[], target: Entry | undefined, action: TabAction) {
  const at = tabs.findIndex((t) => t.path === target?.path)
  if (action !== 'all' && at < 0) return []
  switch (action) {
    case 'close':
      return [tabs[at]]
    case 'others':
      return tabs.filter((_, i) => i !== at)
    case 'right':
      return tabs.slice(at + 1)
    case 'left':
      return tabs.slice(0, at)
    case 'all':
      return tabs
  }
}

export function closeFileTabs(tabs: Entry[], targets: Entry[], active?: string, editing?: string | null) {
  const ids = new Map(targets.map((t) => [t.path, t.id]))
  const keep = (t: Entry) => t.path === editing || ids.get(t.path) !== t.id
  const remaining = tabs.filter(keep)
  const index = tabs.findIndex((t) => t.path === active)
  if (index < 0 || keep(tabs[index])) return { tabs: remaining }
  // Only change the viewer if it was closed. Leave the previous gallery
  // selection, playback position or live browser untouched otherwise.
  const next = tabs.slice(index + 1).find(keep) ?? remaining.at(-1)
  return { tabs: remaining, preview: next ? { files: [next], index: 0, restored: true } : null }
}
