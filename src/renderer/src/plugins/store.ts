import { create } from 'zustand'
import type { PluginInfo, PluginPoint, PluginStatus } from '@core/plugins'
import { createSuffix, may, onlyAdds } from '@core/plugins'
import { localized } from '@core/pluginLook'
import type { Locale } from '@core/preferences'
import { newModel, useAgent } from '../agent/store'
import { confirmed } from '../ui/confirm'
import { openProjectPath } from '../ui/ops'
import type { Entry } from '@core/types'
import { translate } from '../preferences/translate'
import { desktop } from '../sources/runtime'
import { useUi } from '../ui/store'
import { useUsage } from '../usage/store'

export const usePlugins = create<{
  list: PluginInfo[]
  /** Files shown with the ordinary viewer for now. */
  plain: ReadonlySet<string>
  dirty: ReadonlySet<string>
  center: boolean
  /** The list of permissions in place of the list of plugins. */
  points?: boolean
  /** Opened in the list. */
  detail?: string
  /** One that can be installed, unfolded in the list. */
  offer?: string
  /** The source of something for another plugin whose files are shown, instead of the page that tries it. */
  code?: string
  /** One of these that the user is asked about before it is installed. */
  installing?: string
  /** The form for a new one, filled in when a conversation prepared it. */
  build?: Wish
  status: Record<string, PluginStatus>
  /** The page of its own that is shown, instead of the conversation and the workspace. */
  app?: string
  /** All that are kept, the latest last. One that is not shown goes on where it was. */
  apps: string[]
}>(() => ({ list: [], plain: new Set(), dirty: new Set(), center: false, status: {}, apps: [] }))
export interface Wish { name: string; wish: string; folder?: string; /** The point of another plugin it adds to, such as xinghan/field. */ extends?: string }
/** Copies what runs from the source to the installed plugins, and tells its key there. */
export async function installPlugin(plugin: PluginInfo) {
  const key = await window.desktop.plugins.install(plugin.key)
  await refreshPlugins()
  return key
}

export function showPlugins(detail?: string, offer?: string) {
  leaveApp()
  useUsage.setState({ page: false, open: false })
  usePlugins.setState({ center: true, detail, offer, points: false, build: undefined })
}
export const offerPlugin = (build: Wish = { name: '', wish: '' }) => { showPlugins(); usePlugins.setState({ build }) }

const KEEP = 5
export const appId = (key: string) => 'app:' + key
/** Pages of their own: below 插件 in the sidebar, and on phones. Also ones that wait for the user's agreement. */
export const appPlugins = (list: PluginInfo[]) => list.filter((p) => p.scope === 'dev' && !onlyAdds(p.manifest) || p.manifest?.app && p.scope !== 'project')
/** Name and description. Ours are translated here, like everything else of the application, also before they are installed. */
export function wordsOf({ manifest, scope, id }: PluginInfo, locale: Locale): { name: string; description?: string } {
  if (!manifest) return { name: id }
  const { name, description } = localized(manifest, locale), own = scope === 'builtin' && locale !== 'zh-CN'
  return own ? { name: translate(locale, name), description: description && translate(locale, description) } : { name, description }
}
export const pluginName = (plugin: PluginInfo, locale: Locale) => wordsOf(plugin, locale).name
export function showApp(key: string) {
  useUsage.setState({ page: false, open: false })
  usePlugins.setState(({ apps, dirty }) => {
    const next = [...apps.filter((k) => k !== key), key], spare = next.find((k) => k !== key && !dirty.has(appId(k)))
    return { app: key, center: false, build: undefined, apps: next.length > KEEP && spare ? next.filter((k) => k !== spare) : next }
  })
}
/** Back to the project. The page stays as it is. */
export function leaveApp() { if (usePlugins.getState().app) usePlugins.setState({ app: undefined }) }
export function closeApp(key: string) {
  if (usePlugins.getState().app === key) leaveApp()
  usePlugins.setState(({ apps }) => ({ apps: apps.filter((k) => k !== key) }))
}

/** The conversation works inside the plugin's folder, so the agent can only write there. */
export async function startWriting(dir: string, text: string) {
  const agent = useAgent.getState()
  const session = await window.desktop.agent.create(agent.provider, dir, newModel(agent, agent.provider))
  agent.upsert(session)
  agent.select(session.id)
  agent.setView('split')
  if (text) agent.upsert(await window.desktop.agent.send({ sessionId: session.id, text, references: [] }))
}
/** The one that runs from its source, for a plugin that was installed from there. */
export const sourceOf = (list: PluginInfo[], plugin: PluginInfo) => plugin.scope === 'user' ? list.find((p) => p.scope === 'dev' && p.id === plugin.id) : undefined
export const installedOf = (list: PluginInfo[], plugin: PluginInfo) => list.find((p) => p.scope === 'user' && p.id === plugin.id)
/** A plugin that opens files is written inside the open project, where its latest conversation goes on. */
export async function keepWriting(plugin: PluginInfo) {
  const agent = useAgent.getState(), session = agent.sessions.filter((s) => s.cwd === plugin.dir).sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (session) { agent.select(session.id); agent.setView('split') } else await startWriting(plugin.dir, '')
  usePlugins.setState({ center: false })
}
/** The source of a plugin is a project like any other: its files on the canvas, its conversations beside them. */
export async function openSource(source: string, onRoot: (entry: Entry) => void) {
  const { root } = useUi.getState()
  if (root?.path !== source) {
    if (!await openProjectPath(source, onRoot)) return false
    // From one source to another, the way back is still to what the user was doing before.
    if (root) rememberFrom(source, usePlugins.getState().list.some((p) => p.source === root.path) ? cameFrom(root.path) : { path: root.path, name: root.name })
  }
  usePlugins.setState({ center: false, build: undefined, code: undefined, installing: undefined })
  leaveApp()
  return true
}
interface Place { path: string; name: string }
const FROM = 'plugin-from'
const places = (): Record<string, Place> => { try { return JSON.parse(localStorage.getItem(FROM) ?? '{}') ?? {} } catch { return {} } }
/** The project from which the source of a plugin was opened, to go back to. */
export const cameFrom = (source: string): Place | undefined => places()[source]
function rememberFrom(source: string, from?: Place) {
  const { [source]: _, ...rest } = places()
  try { localStorage.setItem(FROM, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(-49), ...(from && from.path !== source ? [[source, from]] : [])]))) } catch { /* Then there is no button for it. */ }
}
export async function enablePlugin(plugin: PluginInfo, on: boolean, auto = false) {
  usePlugins.setState({ list: await window.desktop.plugins.enable(plugin.key, on, plugin.permissions, { opens: plugin.opens, auto }) })
}

/** Which plugin an open page belongs to, by the name it has among everything that can have unsaved changes. */
export const pageOwners = new Map<string, string>()
/** Its pages are loaded again with what is left, so unsaved work on them is asked about first. */
export async function permitPlugin(plugin: PluginInfo, point: PluginPoint, on: boolean, tr: (text: string) => string) {
  const unsaved = on || point === 'notify' || point === 'background' ? [] : [...usePlugins.getState().dirty].filter((id) => pageOwners.get(id) === plugin.key)
  if (unsaved.length && !await confirmed({ title: tr('插件中有未保存的修改，仍要关掉这项权限吗？'), detail: tr('关掉后插件会重新载入，未保存的内容会丢失。'), action: tr('关掉') })) return
  for (const id of unsaved) markDirty(id, false)
  usePlugins.setState({ list: await window.desktop.plugins.permit(plugin.key, point, on) })
}

const change = (key: 'plain' | 'dirty', path: string, on: boolean) => usePlugins.setState((state) => {
  if (state[key].has(path) === on) return state
  const next = new Set(state[key])
  if (on) next.add(path); else next.delete(path)
  return { [key]: next }
})
export const showPlain = (path: string, on: boolean) => change('plain', path, on)
export const markDirty = (path: string, on: boolean) => change('dirty', path, on)
export const pluginView = (entry: Entry | undefined, plain: ReadonlySet<string>) => entry?.plugin && !plain.has(entry.path) ? entry.plugin : undefined

export async function refreshPlugins() {
  if (!desktop) return
  const list = await window.desktop.plugins.list()
  const before = new Map(usePlugins.getState().list.map((p) => [p.key, p.state]))
  usePlugins.setState({ list })
  // Turned off just now, or gone: there is nothing left to show. One that was never on is being asked about.
  for (const key of usePlugins.getState().apps) { const now = list.find((p) => p.key === key); if (!now || now.state === 'off' && before.get(key) === 'on') closeApp(key) }
}
/** What the "new" menus offer in addition to ordinary files. */
export const creators = () => usePlugins.getState().list.flatMap((p) => p.manifest && p.state === 'on' && may(p, 'files')
  ? p.manifest.views.filter((v) => v.create && createSuffix(v)).map((v) => ({ id: 'plugin:' + p.key + '/' + v.id, label: v.create!, key: p.key, view: v.id })) : [])
