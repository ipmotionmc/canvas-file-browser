import { useState } from 'react'
import { ChevronRight, Plus, Puzzle, TriangleAlert, UsersRound } from 'lucide-react'
import { agentBusy } from '@core/agent'
import type { PluginInfo } from '@core/plugins'
import { useAgent } from '../agent/store'
import { useT } from '../preferences/i18n'
import { usePhone } from '../preferences/PhoneAccess'
import { usePreferences } from '../preferences/store'
import { phone } from '../sources/runtime'
import { PluginIcon, tintOf } from './look'
import { appPlugins, offerPlugin, pluginName, showApp, showPlugins, usePlugins } from './store'
import './apps.css'

const place = 'plugins-open'
const remembered = () => { try { return localStorage.getItem(place) } catch { return null } }

/** What a phone may open. Whatever still needs an answer is asked at the computer. */
export const phoneApps = (list: PluginInfo[]) => appPlugins(list).filter((p) => p.state === 'on' && !!p.manifest?.app && p.manifest.app.phone !== false)

/** Opens the list of all plugins, and unfolds to the pages that plugins put here. */
export function SidebarPlugins({ opened }: { /** A drawer goes away once something was chosen. */ opened: () => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), { list, app, center, status, apps } = usePlugins()
  const shares = usePhone((s) => s.status?.shares), sessions = useAgent((s) => s.sessions), [choice, choose] = useState(remembered)
  const items = phone ? phoneApps(list) : appPlugins(list), open = choice === null ? items.length > 0 : choice === 'yes'
  const fold = () => { const next = open ? 'no' : 'yes'; choose(next); try { localStorage.setItem(place, next) } catch { /* For this time only. */ } }
  if (phone && !items.length) return null
  return <div className="plugin-side">
    <div className="plugin-line">
      <button type="button" className="plugin-all" aria-current={center || undefined} onClick={phone ? fold : () => { showPlugins(); opened() }}><Puzzle />{tr('插件')}</button>
      <button type="button" className="plugin-fold" aria-expanded={open} aria-label={tr(open ? '折叠插件' : '展开插件')} title={tr(open ? '折叠插件' : '展开插件')} onClick={fold}><ChevronRight /></button>
    </div>
    {open && <div className="plugin-items" role="group" aria-label={tr('插件界面')}>
      {items.map((plugin) => {
        const now = status[plugin.key], name = pluginName(plugin, locale), writing = plugin.scope === 'dev' && sessions.find((s) => s.projectRoot === plugin.source && agentBusy(s.status))
        const note = plugin.state === 'invalid' ? '有问题' : plugin.state !== 'on' ? '待确认' : writing ? writing.status === 'waiting' ? '等你确认' : '编写中' : plugin.scope === 'dev' ? '开发版' : ''
        const alive = now?.backend === 'running' || apps.includes(plugin.key), down = now?.backend === 'failed', shared = plugin.state === 'on' && shares?.some((s) => s.plugin === plugin.key)
        return <button type="button" key={plugin.key} style={tintOf(plugin)} data-off={plugin.state !== 'on' || undefined} aria-current={app === plugin.key || undefined}
          title={[name, down && tr('后台已停止'), shared && tr('正在分享给同事')].filter(Boolean).join('\n')} onClick={() => { showApp(plugin.key); opened() }}>
          <PluginIcon plugin={plugin} /><span>{name}</span>{note ? <small>{tr(note)}</small> : down ? <TriangleAlert className="plugin-warn" aria-label={tr('后台已停止')} /> : shared ? <UsersRound className="plugin-shared" aria-label={tr('正在分享给同事')} role="img" /> : alive && <i aria-label={tr('正在运行')} role="img" />}
        </button>
      })}
      {!phone && <button type="button" className="plugin-new" onClick={() => { offerPlugin(); opened() }}><Plus /><span>{tr('写一个插件')}</span></button>}
    </div>}
  </div>
}
