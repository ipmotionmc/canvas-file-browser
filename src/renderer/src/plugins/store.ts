import { create } from 'zustand'
import type { PluginInfo } from '@core/plugins'
import { createSuffix } from '@core/plugins'
import type { Entry } from '@core/types'
import { desktop } from '../sources/runtime'
import { useUsage } from '../usage/store'

export const usePlugins = create<{
  list: PluginInfo[]
  /** Files shown with the ordinary viewer for now. */
  plain: ReadonlySet<string>
  dirty: ReadonlySet<string>
  center: boolean
}>(() => ({ list: [], plain: new Set(), dirty: new Set(), center: false }))

export const showPlugins = () => { useUsage.setState({ page: false, open: false }); usePlugins.setState({ center: true }) }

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
  if (desktop) usePlugins.setState({ list: await window.desktop.plugins.list() })
}
/** What the "new" menus offer in addition to ordinary files. */
export const creators = () => usePlugins.getState().list.flatMap((p) => p.state === 'on' && p.manifest
  ? p.manifest.views.filter((v) => v.create && createSuffix(v)).map((v) => ({ id: 'plugin:' + p.key + '/' + v.id, label: v.create!, key: p.key, view: v.id })) : [])
