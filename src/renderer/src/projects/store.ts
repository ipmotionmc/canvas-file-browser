import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { kindOf, type ProjectItem, type ProjectKind } from '@core/projects'
import type { Entry } from '@core/types'
import { useAgent } from '../agent/store'
import { desktop, phone } from '../sources/runtime'
import { showPopup } from '../ui/CanvasMenu'
import { openProjectPath, toast } from '../ui/ops'
import { forgetFolder, recentFolders } from '../workbench/sessionProjects'

export const useProjects = create<{
  items: ReadonlyMap<string, ProjectItem>
  kinds: ProjectKind[]
  loaded: boolean
  /** The files of a plugin's project instead of its page, until another project is opened. */
  files: boolean
  /** This project was opened for a conversation in it, which then stays beside the page. */
  talk?: string
}>(() => ({ items: new Map(), kinds: [], loaded: false, files: false }))

let asked = 0
export async function refreshProjects(also: string[] = []) {
  if (!desktop) return
  const turn = ++asked, more = [...new Set([...also, ...useAgent.getState().sessions.flatMap((s) => s.projectRoot ?? [])])]
  const [items, kinds] = await Promise.all([window.desktop.projects.list(more, recentFolders()), window.desktop.plugins.projectKinds()])
  if (turn === asked) useProjects.setState({ items: new Map(items.map((item) => [item.path, item])), kinds, loaded: true })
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

/**
 * Keeps the list current. A project of a plugin opens as its page alone, with the conversations one click away, and
 * an ordinary one afterwards looks the way it did before.
 */
export function useProjectList(root?: Entry | null) {
  const known = useAgent((s) => [...new Set(s.sessions.map((x) => x.projectRoot))].join('\n')), before = useRef<'split' | 'conversation'>(undefined)
  const { kind } = useProjectKind(root?.path), special = !!kind
  useEffect(() => { if (desktop) void refreshProjects().catch((error) => console.warn('Projects could not be listed', error)) }, [known, root?.path])
  useEffect(() => {
    if (!desktop) return
    const again = () => void refreshProjects().catch(() => {}), off = [window.desktop.projects.onChange(again), window.desktop.plugins.onChange(again)]
    return () => off.forEach((f) => f())
  }, [])
  useEffect(() => {
    if (!root || phone) return
    const agent = useAgent.getState()
    useProjects.setState({ files: false })
    if (special) {
      if (useProjects.getState().talk === root.path || agent.view === 'workspace') return
      before.current = agent.view
      agent.setView('workspace')
    } else if (before.current) {
      if (agent.view === 'workspace') agent.setView(before.current)
      before.current = undefined
    }
  }, [root?.path, special])
}
