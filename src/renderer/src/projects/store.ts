import { useEffect } from 'react'
import { create } from 'zustand'
import { kindOf, type ProjectItem, type ProjectKind } from '@core/projects'
import type { Entry, MenuItem } from '@core/types'
import { useAgent } from '../agent/store'
import { usePreferences } from '../preferences/store'
import { desktop } from '../sources/runtime'
import { showPopup } from '../ui/CanvasMenu'
import { makeProject } from '../plugins/PickProject'
import { pluginName, usePlugins, wordsOf } from '../plugins/store'
import { openProjectPath, toast } from '../ui/ops'
import { forgetFolder, recentFolders } from '../workbench/sessionProjects'
import { kindKey, newKinds } from './kinds'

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
/** What one plugin offers for a project: something new of each kind, and a file that is there already. */
function offered(own: ProjectKind[], tr: (text: string) => string): MenuItem[] {
  const files = own.filter((k) => !k.pick)
  return [...own.map((k) => ({ id: (k.pick ? 'chosen:' : 'project:') + kindKey(k), label: k.create!, note: k.about ?? tr(k.pick ? '先选择内容，再选择放在哪里' : '选择名称和位置'), plugin: k.key })),
    ...files.map((k) => ({ id: 'open:' + kindKey(k), label: files.length > 1 ? tr('打开已有的「{name}」').replace('{name}', k.title) : tr('打开已有的文件'), note: tr('从电脑上选择 {files} 文件').replace('{files}', k.files.map((f) => f.replace(/^\*/, '')).join('、')), plugin: k.key }))]
}
/** Every plugin is one line, with what it offers beside it. */
function offers(kinds: ProjectKind[], tr: (text: string) => string): MenuItem[] {
  const { list } = usePlugins.getState(), { locale } = usePreferences.getState()
  return [...new Set(kinds.map((k) => k.key))].map((key) => {
    const own = kinds.filter((k) => k.key === key), plugin = list.find((p) => p.key === key)
    return { id: 'of:' + key, label: plugin ? pluginName(plugin, locale) : own[0].title, note: (plugin && wordsOf(plugin, locale).description) || own.map((k) => k.create).join('、'), plugin: key, submenu: offered(own, tr) }
  })
}
/** A folder, unless a plugin brings something else. Then the button asks what it is to be. @param pick a folder that is there. Without it only plugins are offered. @param only this one */
export async function newProject(at: HTMLElement, tr: (text: string) => string, pick: (() => void) | undefined, onRoot: (entry: Entry) => void, only?: string) {
  const kinds = newKinds(useProjects.getState().kinds).filter((k) => !only || k.key === only)
  if (!kinds.length) return pick?.()
  const { left, bottom } = at.getBoundingClientRect()
  const id = await showPopup(only ? offered(kinds, tr) : [
    { id: 'blank', label: tr('新建空白项目'), note: tr('选择名称和位置，用画布整理') }, { id: 'pick', label: tr('打开已有的文件夹'), note: tr('从电脑上选择') }, { type: 'separator' }, ...offers(kinds, tr),
  ], left, bottom + 4, { title: tr('新建项目'), label: '新建项目' })
  if (!id) return
  if (id === 'pick') return pick?.()
  try {
    const key = id.slice(id.indexOf(':') + 1), path = await (id === 'blank' ? window.desktop.projects.create('') : id.startsWith('open:') ? window.desktop.projects.adopt(key) : makeProject(kinds.find((k) => kindKey(k) === key)!))
    if (!path) return
    // Known by what it is before it opens, so it does not begin as a canvas.
    await refreshProjects([path])
    usePlugins.setState({ center: false })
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
