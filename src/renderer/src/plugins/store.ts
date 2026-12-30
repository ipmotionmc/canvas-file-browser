import { create } from 'zustand'
import type { PluginInfo, PluginStatus } from '@core/plugins'
import { createSuffix } from '@core/plugins'
import { localized } from '@core/pluginLook'
import type { Locale } from '@core/preferences'
import { leaveWorkshop, newModel, useAgent } from '../agent/store'
import type { AgentSession } from '@core/agent'
import type { Entry } from '@core/types'
import { desktop } from '../sources/runtime'
import { useUsage } from '../usage/store'

export const usePlugins = create<{
  list: PluginInfo[]
  /** Files shown with the ordinary viewer for now. */
  plain: ReadonlySet<string>
  dirty: ReadonlySet<string>
  center: boolean
  /** Opened in the list. */
  detail?: string
  /** The form for a new one, filled in when a conversation prepared it. */
  build?: Wish
  status: Record<string, PluginStatus>
  /** The page of its own that is shown, instead of the conversation and the workspace. */
  app?: string
  /** All that are kept, the latest last. One that is not shown goes on where it was. */
  apps: string[]
  /** The conversation that writes it shows next to it. */
  beside: boolean
}>(() => ({ list: [], plain: new Set(), dirty: new Set(), center: false, status: {}, apps: [], beside: false }))
export interface Wish { name: string; wish: string; folder?: string }
/** Copies what runs from the source to the installed plugins, and tells its key there. */
export async function installPlugin(plugin: PluginInfo) {
  const key = await window.desktop.plugins.install(plugin.key)
  await refreshPlugins()
  return key
}

export function showPlugins(detail?: string) {
  leaveApp()
  useUsage.setState({ page: false, open: false })
  usePlugins.setState({ center: true, detail, build: undefined })
}
export const offerPlugin = (build: Wish = { name: '', wish: '' }) => { showPlugins(); usePlugins.setState({ build }) }

const KEEP = 5
export const appId = (key: string) => 'app:' + key
/** Pages of their own: below 插件 in the sidebar, and on phones. Also ones that wait for the user's agreement. */
export const appPlugins = (list: PluginInfo[]) => list.filter((p) => p.scope === 'dev' || p.manifest?.app && p.scope !== 'project')
export const pluginName = (plugin: PluginInfo, locale: Locale) => plugin.manifest ? localized(plugin.manifest, locale).name : plugin.id
export function showApp(key: string, beside = false) {
  if (!beside) leaveWorkshop()
  useUsage.setState({ page: false, open: false })
  usePlugins.setState(({ apps, dirty }) => {
    const next = [...apps.filter((k) => k !== key), key], spare = next.find((k) => k !== key && !dirty.has(appId(k)))
    return { app: key, beside, center: false, build: undefined, apps: next.length > KEEP && spare ? next.filter((k) => k !== spare) : next }
  })
}
/** Back to the project. The page stays as it is. */
export function leaveApp() {
  leaveWorkshop()
  if (usePlugins.getState().app) usePlugins.setState({ app: undefined, beside: false })
}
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
/** Where a plugin is written. */
const home = (plugin: PluginInfo) => plugin.source ?? plugin.dir
/** The one that runs from its source, for a plugin that was installed from there. */
export const sourceOf = (list: PluginInfo[], plugin: PluginInfo) => plugin.scope === 'user' ? list.find((p) => p.scope === 'dev' && p.id === plugin.id) : undefined
export const installedOf = (list: PluginInfo[], plugin: PluginInfo) => list.find((p) => p.scope === 'user' && p.id === plugin.id)
/** Conversations about a plugin, the latest first. Improving one can take several. */
export const writings = (sessions: AgentSession[], plugin: PluginInfo) => sessions.filter((s) => s.cwd === home(plugin) || !!plugin.source && s.projectRoot === plugin.source).sort((a, b) => b.updatedAt - a.updatedAt)
/**
 * Goes on with a conversation about it. Only plugins written here have one.
 * @param id one of them, or null for a new one. Without it the latest.
 */
export async function keepWriting(plugin: PluginInfo, id?: string | null) {
  const agent = useAgent.getState(), all = writings(agent.sessions, plugin)
  // One that nobody wrote into yet is as good as new.
  const session = id === null ? all.find((s) => !s.messages.length && !s.partial) : id ? all.find((s) => s.id === id) : all[0]
  if (session) { agent.select(session.id); agent.setView('split') } else await startWriting(home(plugin), '')
  if (plugin.scope === 'dev') showApp(plugin.key, true)
  else usePlugins.setState({ center: false })
}
export async function enablePlugin(plugin: PluginInfo, on: boolean) {
  usePlugins.setState({ list: await window.desktop.plugins.enable(plugin.key, on, plugin.permissions) })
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
export const creators = () => usePlugins.getState().list.flatMap((p) => p.state === 'on' && p.manifest
  ? p.manifest.views.filter((v) => v.create && createSuffix(v)).map((v) => ({ id: 'plugin:' + p.key + '/' + v.id, label: v.create!, key: p.key, view: v.id })) : [])
