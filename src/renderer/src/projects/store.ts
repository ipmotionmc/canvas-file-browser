import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { kindOf, type ProjectItem, type ProjectKind } from '@core/projects'
import type { Entry } from '@core/types'
import { useAgent } from '../agent/store'
import { desktop, phone } from '../sources/runtime'
import { forgetFolder, recentFolders } from '../workbench/sessionProjects'

export const useProjects = create<{
  items: ReadonlyMap<string, ProjectItem>
  kinds: ProjectKind[]
  loaded: boolean
  /** The form for a new one. */
  making: boolean
  /** The files of a plugin's project instead of its page, until another project is opened. */
  files: boolean
  /** This project was opened for a conversation in it, which then stays beside the page. */
  talk?: string
}>(() => ({ items: new Map(), kinds: [], loaded: false, making: false, files: false }))

let asked = 0
export async function refreshProjects() {
  if (!desktop) return
  const turn = ++asked, more = [...new Set(useAgent.getState().sessions.flatMap((s) => s.projectRoot ?? []))]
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
export const newProject = () => useProjects.setState({ making: true })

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
