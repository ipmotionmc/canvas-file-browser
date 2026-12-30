import { useEffect } from 'react'
import { create } from 'zustand'
import { kindOf, type ProjectItem, type ProjectKind } from '@core/projects'
import type { Entry } from '@core/types'
import { useAgent } from '../agent/store'
import { usePreferences } from '../preferences/store'
import { desktop } from '../sources/runtime'
import { showPopup } from '../ui/CanvasMenu'
import { openProjectPath, toast } from '../ui/ops'
import { forgetFolder, recentFolders } from '../workbench/sessionProjects'

export const useProjects = create<{
  items: ReadonlyMap<string, ProjectItem>
  kinds: ProjectKind[]
  loaded: boolean
}>(() => ({ items: new Map(), kinds: [], loaded: false }))

let asked = 0
export async function refreshProjects(also: string[] = []) {
  if (!desktop) return
  const turn = ++asked, more = [...new Set([...also, ...useAgent.getState().sessions.flatMap((s) => s.projectRoot ?? [])])]
  const [items, kinds] = await Promise.all([window.desktop.projects.list(more, recentFolders()), window.desktop.plugins.projectKinds()])
  const { locale } = usePreferences.getState()
  if (turn === asked) useProjects.setState({ items: new Map(items.map((item) => [item.path, item])), kinds: kinds.map((k) => ({ ...k, ...k.locales?.[locale] })), loaded: true })
}
/** Folders the user opened, the latest first. */
export const listedProjects = (items: ReadonlyMap<string, ProjectItem>) => [...items.values()].filter((i) => i.listed).sort((a, b) => b.openedAt - a.openedAt).map((i) => i.path)
/** What shows this project, when it is not the canvas. */
export function useProjectKind(path?: string) {
  const { items, kinds } = useProjects(), item = path === undefined ? undefined : items.get(path)
  return { item, kind: kindOf(kinds, item) }
}
export const kindKey = (kind: ProjectKind) => kind.plugin + '/' + kind.kind
export const newKinds = (kinds: ProjectKind[]) => kinds.filter((k) => k.create && k.suffix)
/** A folder, unless a plugin brings something else. Then the button asks what it is to be. */
export async function newProject(at: HTMLElement, tr: (text: string) => string, pick: () => void, onRoot: (entry: Entry) => void) {
  const kinds = newKinds(useProjects.getState().kinds)
  if (!kinds.length) return pick()
  const { left, bottom } = at.getBoundingClientRect()
  const id = await showPopup([{ id: 'pick', label: tr('文件夹') }, ...kinds.map((k) => ({ id: 'plugin:' + kindKey(k), label: k.title })), { type: 'separator' }, ...kinds.map((k) => ({ id: 'open:' + kindKey(k), label: tr('打开已有的「{name}」').replace('{name}', k.title) }))], left, bottom + 4, { title: tr('新建项目'), label: '新建项目' })
  if (!id) return
  if (id === 'pick') return pick()
  try {
    const key = id.slice(id.indexOf(':') + 1), path = await (id.startsWith('open:') ? window.desktop.projects.adopt(key) : window.desktop.projects.create(key))
    if (!path) return
    // Known by what it is before it opens, so it does not begin as a canvas.
    await refreshProjects([path])
    await openProjectPath(path, onRoot)
  } catch (error) { toast((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''), { kind: 'bad' }) }
}

/** Out of the list, and no longer among the last ones. The folder stays. */
export async function forgetProject(path: string) {
  forgetFolder(path)
  await window.desktop.projects.remove(path)
}

/** Keeps the list current. */
export function useProjectList(root?: Entry | null) {
  const known = useAgent((s) => [...new Set(s.sessions.map((x) => x.projectRoot))].join('\n'))
  useEffect(() => { if (desktop) void refreshProjects().catch((error) => console.warn('Projects could not be listed', error)) }, [known, root?.path])
  useEffect(() => {
    if (!desktop) return
    const again = () => void refreshProjects().catch(() => {}), off = [window.desktop.projects.onChange(again), window.desktop.plugins.onChange(again), usePreferences.subscribe((now, before) => { if (now.locale !== before.locale) again() })]
    return () => off.forEach((f) => f())
  }, [])
}
/** A folder has a canvas and lists. The project of a plugin is its page alone. */
export function hasCanvas(path?: string) { const { items, kinds } = useProjects.getState(); return !path || !kindOf(kinds, items.get(path)) }
