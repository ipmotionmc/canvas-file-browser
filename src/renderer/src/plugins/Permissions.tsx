import { useState } from 'react'
import { AppWindow, Bell, Blocks, FileText, FolderOpen, FolderPen, Globe, LogIn, Puzzle, Server, ShieldCheck, Sparkles, SquareTerminal, Timer, type LucideIcon } from 'lucide-react'
import { heldBy, may, permissionPoints, pointsOf, type PluginInfo, type PluginPoint } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { phone } from '../sources/runtime'
import { PluginIcon, tintOf } from './look'
import { permitPlugin, pluginName, usePlugins } from './store'
import './plugins.css'
import './apps.css'

const icons: Record<PluginPoint, LucideIcon> = { files: FileText, 'project:read': FolderOpen, 'project:write': FolderPen, network: Globe, account: LogIn, plugins: Blocks, extends: Puzzle, backend: Server, process: SquareTerminal, agent: Sparkles, background: Timer, notify: Bell }
const everyPoint = Object.keys(permissionPoints) as PluginPoint[]
export const scopeNames = { builtin: '官方', user: '个人', project: '当前项目', dev: '开发版' } as const

/** Which ones, and what they say they are good for. */
const lenders = (ids: string[], tr: (text: string) => string) => ids.map((id) => { const m = usePlugins.getState().list.find((p) => p.id === id)?.manifest; return m ? tr(m.name) + (m.provides ? '：' + tr(m.provides.about) : '') : id }).join('；')
/** What it adds things to, and what it gets to see there. */
const extended = (plugin: PluginInfo, tr: (text: string) => string) => { const all = plugin.manifest?.extends?.map((e) => e.point) ?? []; return pointNames(all, tr) }
export function pointNames(points: string[], tr: (text: string) => string) {
  return [...new Set(points)].map((point) => {
    const [id, at] = point.split('/'), m = usePlugins.getState().list.find((p) => p.id === id && p.scope !== 'project')?.manifest, found = m?.points?.find((p) => p.id === at)
    return tr(m?.name ?? id) + ' · ' + tr(found?.title ?? at) + (found?.gives ? '：' + tr(found.gives) : '')
  }).join('\n')
}
/** One thing one plugin may do. It takes effect at once. */
function PermitSwitch({ plugin, point, label, fail }: { plugin: PluginInfo; point: PluginPoint; label: string; fail: (text: string) => void }) {
  const tr = useT(), [busy, setBusy] = useState(false)
  const flip = async () => {
    setBusy(true)
    fail('')
    try { await permitPlugin(plugin, point, plugin.denied.includes(point), tr) } catch (error) { fail((error instanceof Error ? error.message : String(error)).replace(/^.*?Error: /, '')) } finally { setBusy(false) }
  }
  return <button type="button" role="switch" className="plugin-switch" aria-checked={may(plugin, point)} aria-label={label} disabled={busy || !!heldBy(plugin, point)} onClick={() => void flip()}><i /></button>
}

/** One of the points by itself, where there is no plugin yet that could be asked. */
export function PointRow({ point, text }: { point: PluginPoint; text?: string }) {
  const tr = useT(), Icon = icons[point], { label, about } = permissionPoints[point]
  return <li data-strong={point === 'process' || undefined}><Icon /><div><strong>{tr(label)}</strong>{text && <span>{text}</span>}<small>{tr(about)}</small></div></li>
}

/**
 * Everything a plugin may do, in words a person can check. The same list before it is enabled, when it is installed
 * and in its details.
 * @param edit with a switch for each
 * @param before the version that is there already. What it did not have is marked.
 */
export function Permissions({ plugin, edit = false, before }: { plugin: PluginInfo; edit?: boolean; before?: PluginInfo }) {
  const tr = useT(), [error, fail] = useState(''), points = pointsOf(plugin.manifest), had = pointsOf(before?.manifest)
  const reads = plugin.manifest?.views.every((v) => v.readonly)
  return <><ul className="plugin-permissions">
    {points.map((point) => {
      const Icon = icons[point], { label, about } = permissionPoints[point], other = heldBy(plugin, point), on = may(plugin, point)
      const added = !!before && (!had.includes(point) || point === 'files' && plugin.opens.some((o) => !before.opens.includes(o)) || point === 'extends' && plugin.manifest?.extends?.some((e) => !before.manifest?.extends?.some((b) => b.point === e.point)) || point === 'account' && plugin.manifest?.signIn?.some((s) => !before.manifest?.signIn?.includes(s)))
      return <li key={point} data-strong={point === 'process' || undefined} data-off={!on || undefined}><Icon />
        <div><strong>{tr(label)}{added && <em>{tr('新增')}</em>}{!on && !edit && <em>{tr('已关闭')}</em>}</strong>
          {point === 'files' && <span>{tr(reads ? '查看项目里的这些文件' : '查看和修改项目里的这些文件') + '：' + plugin.opens.join('、')}</span>}
          {point === 'account' && <span>{(plugin.manifest?.signIn ?? []).map((site) => site.replace(/^https:\/\//, '')).join('、')}</span>}
          {point === 'plugins' && <span>{lenders(plugin.manifest?.uses ?? [], tr)}</span>}
          {point === 'extends' && <span>{extended(plugin, tr)}</span>}
          <small>{other ? tr('需要先打开「{name}」').replace('{name}', tr(permissionPoints[other].label)) : tr(about)}</small></div>
        {edit && !phone && <PermitSwitch plugin={plugin} point={point} label={tr(label)} fail={fail} />}</li>
    })}
    {!points.some((p) => p !== 'notify') && <li><ShieldCheck /><div><strong>{tr('只能读写它自己的数据，不能访问网络和其他文件。')}</strong></div></li>}
  </ul>{error && <p role="alert" className="plugin-alert">{error}</p>}</>
}

/** The other way round: for each thing a plugin can do, which ones do it. */
export function PermissionCenter({ select }: { select: (key: string) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), list = usePlugins((s) => s.list), [error, fail] = useState('')
  return <div className="plugin-points">
    <div className="skill-intro"><div><h1>{tr('插件权限')}</h1><p>{tr('每项权限有哪些插件在用。关掉后立即生效，更新插件也不会自动打开。')}</p></div></div>
    {error && <p role="alert" className="plugin-alert">{error}</p>}
    {everyPoint.map((point) => {
      const Icon = icons[point], { label, about } = permissionPoints[point], users = list.filter((p) => pointsOf(p.manifest).includes(point))
      const on = users.filter((p) => p.state === 'on' && may(p, point)).length
      return <section key={point} data-point={point} data-strong={point === 'process' || undefined}>
        <header><Icon /><div><h2>{tr(label)}</h2><p>{tr(about)}</p></div><small>{users.length ? tr('{on} 个可用，共 {n} 个').replace('{on}', String(on)).replace('{n}', String(users.length)) : tr('没有插件使用')}</small></header>
        {!!users.length && <ul>{users.map((plugin) => {
          const name = pluginName(plugin, locale), other = heldBy(plugin, point)
          return <li key={plugin.key} data-key={plugin.key} style={tintOf(plugin)}>
            <span className="plugin-mark">{plugin.manifest ? <PluginIcon plugin={plugin} /> : <AppWindow />}</span>
            <button type="button" className="plugin-name" onClick={() => select(plugin.key)}>{name}</button>
            <small>{[tr(scopeNames[plugin.scope]), plugin.state === 'on' ? '' : tr(plugin.state === 'off' ? '未启用' : plugin.state === 'changed' ? '待确认' : '有问题'), point === 'files' ? plugin.opens.join('、') : '', other ? tr('需要先打开「{name}」').replace('{name}', tr(permissionPoints[other].label)) : ''].filter(Boolean).join(' · ')}</small>
            {!phone && <PermitSwitch plugin={plugin} point={point} label={name + ' · ' + tr(label)} fail={fail} />}
          </li>
        })}</ul>}
      </section>
    })}
  </div>
}
