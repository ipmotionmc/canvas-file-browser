import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { PluginActivity, PluginInfo, PluginStatus } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { phone } from '../sources/runtime'
import { usePlugins } from './store'

const groups = { 全部: () => true, 日志: (l: PluginActivity) => l.kind === 'log', 错误: (l: PluginActivity) => l.kind === 'error' } as const
const backendText: Record<PluginStatus['backend'], string> = { off: '后台未运行', running: '后台运行中', waiting: '后台正在重启', failed: '后台已停止' }

/** What a plugin did, newest first. It keeps up while it is open. */
export function useActivity(key: string) {
  const [lines, show] = useState<PluginActivity[]>()
  useEffect(() => {
    let live = true
    const read = () => void window.desktop.plugins.activity(key).then((list) => { if (live) show([...list].reverse()) }, () => { if (live) show([]) })
    read()
    const stop = window.desktop.plugins.onActivity((id) => { if (id === key) read() })
    return () => { live = false; stop() }
  }, [key])
  return lines
}
export function Activity({ plugin, close }: { plugin: PluginInfo; close?: () => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), lines = useActivity(plugin.key), status = usePlugins((s) => s.status[plugin.key])
  const [group, filter] = useState<keyof typeof groups>('全部'), shown = lines?.filter(groups[group])
  const today = new Date().toDateString()
  const time = (at: number) => { const d = new Date(at); return d.toLocaleString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', ...(d.toDateString() !== today && { month: 'numeric', day: 'numeric' }) }) }
  return <aside className="plugin-activity" aria-label={tr('活动记录')}>
    <div className="plugin-activity-head"><h3>{tr('活动记录')}</h3>
      {!!lines?.length && !phone && <button type="button" onClick={() => void window.desktop.plugins.clearActivity(plugin.key)}>{tr('清空')}</button>}
      {close && <button type="button" className="plugin-icon" aria-label={tr('关闭')} onClick={close}><X /></button>}</div>
    {status && <p className="plugin-activity-now" data-state={status.backend}>{[...(plugin.manifest?.main ? [tr(backendText[status.backend])] : []), tr('{n} 个界面打开').replace('{n}', String(status.pages))].join(' · ')}{status.error && <small>{status.error}</small>}</p>}
    <div className="plugin-activity-kinds" role="group" aria-label={tr('筛选')}>{(Object.keys(groups) as (keyof typeof groups)[]).map((g) => <button type="button" key={g} aria-pressed={g === group} onClick={() => filter(g)}>{tr(g)}</button>)}</div>
    {shown && !shown.length && <p className="plugin-activity-none">{tr(group === '全部' ? '打开、调用和报错都会记在这里，只保存在这台电脑上。' : '没有这类记录')}</p>}
    <ol>{shown?.map((l) => <li key={l.id} data-kind={l.kind}><time dateTime={new Date(l.at).toISOString()}>{time(l.at)}</time>
      <span>{l.kind === 'call' ? tr('调用') + ' ' + l.text : l.kind === 'allow' ? l.text.split('：').map(tr).join(tr('：')) : tr(l.text)}<small>{[l.phone && tr('手机'), l.ms !== undefined && l.ms + ' ms', l.n && '×' + l.n].filter(Boolean).join(' · ')}</small></span></li>)}</ol>
  </aside>
}
