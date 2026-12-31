import { create } from 'zustand'
import type { ProjectContext, ProjectTab } from '@core/plugins'
import { useUi } from '../ui/store'

interface Kept { open: ProjectTab[]; at: string | null }
interface State extends Kept {
  /** The project these belong to. */
  root?: string
  /** As the page last said, also for things without a tab. */
  items: ProjectTab[]
  /** What its page has the user look at, for the next message. */
  context: ProjectContext[]
  /** Left out by the user, for as long as it stays the same. */
  dropped: string[]
  reload?: () => void
}
const KEY = 'project-tabs', LIMIT = 100
const read = (): Record<string, Kept> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { return {} } }
export const useProjectTabs = create<State>(() => ({ items: [], open: [], at: null, context: [], dropped: [] }))
useProjectTabs.subscribe(({ root, open, at }, before) => {
  if (!root || root !== before.root || open === before.open && at === before.at) return
  const { [root]: _, ...rest } = read()
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(1 - LIMIT), [root, { open, at }]]))) } catch { /* They are only gone after a restart. */ }
})

/** Before the page of a project is there, its tabs are the ones of the last time. */
export function enterProject(root: string) {
  const { open = [], at = null } = read()[root] ?? {}
  useProjectTabs.setState({ root, items: open, open, at, context: [], dropped: [], reload: undefined })
}
export function leaveProject(root: string) { if (useProjectTabs.getState().root === root) useProjectTabs.setState({ root: undefined, items: [], open: [], at: null, context: [], dropped: [], reload: undefined }) }

/** The page says what there is. Tabs of what is gone close, and one that was never open begins with the first thing. */
export function setItems(root: string, items: ProjectTab[]): { id: string | null } {
  const { root: now, open, at } = useProjectTabs.getState()
  if (now !== root) return { id: null }
  useProjectTabs.setState({ items })
  if (!read()[root] && !open.length && items.length) { useProjectTabs.setState({ open: [items[0]], at: items[0].id }); return { id: items[0].id } }
  const names = new Map(items.map((i) => [i.id, i.name])), next = without(open, at, (id) => !names.has(id))
  const named = next.open.map((t) => names.get(t.id) === t.name ? t : { id: t.id, name: names.get(t.id)! })
  if (named.length !== open.length || named.some((t, i) => t !== open[i]) || next.at !== at) useProjectTabs.setState({ open: named, at: next.at })
  return { id: next.at }
}
/** Closing what is shown goes on with the one to its right, or the last one. */
export function without(all: ProjectTab[], at: string | null, gone: (id: string) => boolean): Kept {
  const left = all.filter((t) => !gone(t.id)), index = all.findIndex((t) => t.id === at)
  return { open: left, at: index < 0 ? null : gone(at!) ? (all.slice(index + 1).find((t) => !gone(t.id)) ?? left.at(-1))?.id ?? null : at }
}
/** Shows one thing, or all of them. Files and the browser step aside. */
export function openItem(id: string | null) {
  const { root, open } = useProjectTabs.getState(), ui = useUi.getState()
  if (!root) return
  const name = id === null ? undefined : useProjectTabs.getState().items.find((i) => i.id === id)?.name
  if (id !== null && !open.some((t) => t.id === id)) {
    if (name === undefined) return
    useProjectTabs.setState({ open: [...open, { id, name }] })
  }
  useProjectTabs.setState({ at: id })
  if (ui.preview || ui.browser === 'visible') ui.set({ preview: null, pathEditing: null, ...(ui.browser === 'visible' && { browser: 'background' as const }) })
}
export function closeItems(gone: (id: string) => boolean) {
  const { open, at } = useProjectTabs.getState()
  useProjectTabs.setState(without(open, at, gone))
}

const mark = (c: ProjectContext) => c.id + '\n' + c.text
export const dropContext = (item: ProjectContext) => useProjectTabs.setState(({ dropped }) => ({ dropped: [...dropped, mark(item)] }))
/** Nothing of the page counts while a file or the browser is in front of it. */
export const shownContext = ({ context, dropped }: Pick<State, 'context' | 'dropped'>, covered: boolean) => covered ? [] : context.filter((c) => !dropped.includes(mark(c)))
export function messageContext(root: string | null): ProjectContext[] | undefined {
  const state = useProjectTabs.getState(), { preview, browser } = useUi.getState(), file = preview?.files[preview.index]
  if (!root || state.root !== root) return
  const items = file && browser !== 'visible' ? [{ id: 'file', text: '打开的文件：' + file.path }] : shownContext(state, browser === 'visible')
  return items.length ? items : undefined
}
export function setContext(root: string, context: ProjectContext[]) {
  if (useProjectTabs.getState().root !== root) return
  useProjectTabs.setState(({ dropped }) => ({ context, dropped: dropped.filter((d) => context.some((c) => mark(c) === d)) }))
}
