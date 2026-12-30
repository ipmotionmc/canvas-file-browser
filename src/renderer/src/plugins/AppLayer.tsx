import { useRef, useState } from 'react'
import { Check, ChevronLeft, Download, Ellipsis, ListTree, MessagesSquare, PanelLeft, PencilLine, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { permissionLabels, type PluginInfo, type PluginPage } from '@core/plugins'
import type { Entry, MenuItem } from '@core/types'
import { useAgent } from '../agent/store'
import { goBack, useMobile } from '../mobile/nav'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { host, native, phone } from '../sources/runtime'
import { openProjectPath, toast } from '../ui/ops'
import { Activity } from './Activity'
import { PluginIcon, tintOf } from './look'
import { PageNotes, PagePlace } from './PluginLayer'
import { appId, closeApp, enablePlugin, installedOf, installPlugin, keepWriting, markDirty, pluginName, showApp, showPlugins, sourceOf, usePlugins, writings } from './store'
import { usePage } from './usePage'
import './plugins.css'
import './apps.css'

export const problem = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')

/** Pages of their own. They stay loaded while something else shows, also when another project is opened. */
export function AppLayer({ onRoot }: { onRoot: (entry: Entry) => void }) {
  const { apps, app, list } = usePlugins()
  return <div className="plugin-apps" hidden={!app}>{apps.map((key) => {
    const plugin = list.find((p) => p.key === key)
    return plugin && <AppPage key={key} plugin={plugin} visible={key === app} onRoot={onRoot} />
  })}</div>
}

function AppPage({ plugin, visible, onRoot }: { plugin: PluginInfo; visible: boolean; onRoot: (entry: Entry) => void }) {
  const tr = useT(), mobile = useMobile(), locale = usePreferences((s) => s.locale), beside = usePlugins((s) => s.beside)
  const list = usePlugins((s) => s.list), dev = plugin.scope === 'dev', installed = dev ? installedOf(list, plugin) : undefined, same = !!installed && installed.content === plugin.content
  /** Where it is changed: here, or in the source it was installed from. */
  const written = dev ? plugin : sourceOf(list, plugin)
  const [installing, setInstalling] = useState(false)
  const install = async () => {
    if (installed && !confirm(tr('用开发版 {new} 替换已安装的 {old} 吗？已安装插件的数据会保留。').replace('{new}', plugin.manifest?.version ?? '').replace('{old}', installed.manifest?.version ?? ''))) return
    setInstalling(true)
    try { await installPlugin(plugin); toast(tr('已安装。侧边栏里没有「开发版」标记的就是它。'), { kind: 'ok' }) } catch (error) { toast(problem(error), { kind: 'bad' }) } finally { setInstalling(false) }
  }
  const [log, showLog] = useState(false), reload = useRef<() => void>(undefined)
  const name = pluginName(plugin, locale), status = usePlugins((s) => s.status[plugin.key])
  const close = () => {
    if (usePlugins.getState().dirty.has(appId(plugin.key)) && !confirm(tr('插件中有未保存的修改，仍要关闭吗？') + '\n' + name)) return
    if (mobile) goBack()
    closeApp(plugin.key)
  }
  const act = (work: Promise<unknown>) => void work.catch((error) => toast(problem(error), { kind: 'bad' }))
  const more = async (event: React.MouseEvent) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const running = status?.backend === 'running' || status?.backend === 'waiting'
    const items: MenuItem[] = [
      { id: 'reload', label: tr('重新载入') },
      ...(mobile ? [{ id: 'log', label: tr('活动记录') }] : []),
      ...(!phone && plugin.manifest?.main && plugin.state === 'on' ? [{ id: 'restart', label: tr(running ? '重启后台' : '启动后台') }, ...(running ? [{ id: 'stop', label: tr('停止后台') }] : [])] : []),
      ...(!phone ? [{ type: 'separator' as const }, ...(native ? [{ id: 'folder', label: tr(dev ? '打开源码目录' : '打开插件文件夹') }] : []), ...(dev ? [{ id: 'project', label: tr('作为项目打开源码') }] : []), { id: 'about', label: tr('详情与权限') }] : []),
    ]
    const id = await host.popupMenu(items, left, bottom)
    if (id === 'reload') reload.current?.()
    if (id === 'log') showLog(true)
    if (id === 'restart') act(window.desktop.plugins.backend(plugin.key, true))
    if (id === 'stop') act(window.desktop.plugins.backend(plugin.key, false))
    if (id === 'folder') act(window.desktop.agent.openDirectory({ project: plugin.source ?? plugin.dir }))
    if (id === 'project') act(openProjectPath(plugin.source!, onRoot))
    if (id === 'about') showPlugins(plugin.key)
  }
  const talks = async (event: React.MouseEvent) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect(), { sessions, activeId } = useAgent.getState(), all = writings(sessions, written!).slice(0, 20)
    const id = await host.popupMenu([{ id: 'new', label: tr('新对话') }, ...(all.length ? [{ type: 'separator' as const }] : []),
      ...all.map((s) => ({ id: s.id, label: s.title + (beside && s.id === activeId ? '  ✓' : '') }))], left, bottom)
    if (id) act(keepWriting(written!, id === 'new' ? null : id))
  }
  return <section className="plugin-app" hidden={!visible} aria-label={name} style={tintOf(plugin)}>
    {mobile ? <header className="phone-bar"><button type="button" className="phone-back" aria-label={tr('返回')} onClick={goBack}><ChevronLeft /></button><div><h2>{name}</h2></div>
      <button type="button" aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button></header>
      : <header><span className="plugin-mark"><PluginIcon plugin={plugin} /></span><strong>{name}{dev && <em className="plugin-dev">{tr('开发版')}</em>}</strong>
        {status?.backend === 'failed' && <button type="button" className="plugin-down" onClick={() => showLog(true)}><TriangleAlert />{tr('后台已停止')}</button>}
        {written && !phone && <button type="button" aria-pressed={beside} title={tr('和写它的对话并排，边说边改')} onClick={() => beside ? showApp(plugin.key) : act(keepWriting(written))}>{beside ? <PanelLeft /> : <PencilLine />}{tr(beside ? '收起对话' : '修改')}</button>}
        {dev && !phone && <button type="button" className="plugin-install" disabled={plugin.state !== 'on' || same || installing} title={tr('复制到安装目录，用自己的数据运行')} onClick={() => void install()}>{same ? <Check /> : <Download />}{tr(same ? '已安装' : installed ? '更新安装' : '安装')}</button>}
        {written && !phone && <button type="button" className="plugin-icon" title={tr('开发对话')} aria-label={tr('开发对话')} aria-haspopup="menu" onClick={(e) => void talks(e)}><MessagesSquare /></button>}
        <button type="button" className="plugin-icon" aria-pressed={log} title={tr('活动记录')} aria-label={tr('活动记录')} onClick={() => showLog(!log)}><ListTree /></button>
        <button type="button" className="plugin-icon" title={tr('更多')} aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button>
        <button type="button" className="plugin-icon" title={tr('关闭')} aria-label={tr('关闭')} onClick={close}><X /></button>
      </header>}
    <div className="plugin-app-body">
      {plugin.state === 'on' ? <AppFrame plugin={plugin} visible={visible} reload={reload} /> : <Gate plugin={plugin} />}
      {log && <Activity plugin={plugin} close={() => showLog(false)} />}
    </div>
  </section>
}

function AppFrame({ plugin, visible, reload }: { plugin: PluginInfo; visible: boolean; reload: React.RefObject<(() => void) | undefined> }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null)
  const page = usePage(place, { id: appId(plugin.key), plugin: plugin.key, visible, open: () => window.desktop.plugins.openApp(plugin.key, phone), ui: (method, args, page) => action(plugin, page, method, args) })
  reload.current = page.reload
  return <div className="plugin-app-main"><PageNotes page={page} />
    <PagePlace place={place} page={page}>{!phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button>}</PagePlace></div>
}
/** What such a page may ask the window to do. None of it touches the open project. */
async function action(plugin: PluginInfo, page: PluginPage, method: string, [value, kind]: any[]) {
  switch (method) {
    case 'ui.toast': return toast(value, { kind: kind ?? 'ok' })
    case 'ui.dirty': return markDirty(appId(plugin.key), value)
    case 'ui.copy': return host.copyText(value)
    case 'ui.browse':
      if (!plugin.permissions.includes('network')) throw Error('插件没有访问网络的权限')
      if (!native) return void open(value, '_blank', 'noopener')
      return void await window.desktop.browser.run({ kind: 'open', url: value })
    case 'ui.export': {
      const response = await fetch(page.base + 'file/' + String(value).split('/').map(encodeURIComponent).join('/'))
      if (!response.ok) throw Error('找不到文件')
      const url = URL.createObjectURL(await response.blob()), link = document.createElement('a')
      link.href = url; link.download = String(value).split('/').at(-1)!; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      return
    }
  }
}

export function Permissions({ plugin }: { plugin: PluginInfo }) {
  const tr = useT()
  return <ul className="plugin-permissions">{plugin.permissions.length ? plugin.permissions.map((p) => <li key={p} data-strong={p === 'process' || undefined}><ShieldCheck />{tr(permissionLabels[p])}</li>)
    : <li><ShieldCheck />{tr(plugin.manifest?.app ? '只能读写它自己的数据，不能访问网络和其他文件。' : '只能查看和修改用它打开的文件，不能访问网络和其他文件。')}</li>}</ul>
}
/** Instead of the page while it may not run: what it wants, or what is wrong with it. */
function Gate({ plugin }: { plugin: PluginInfo }) {
  const tr = useT(), [error, fail] = useState(''), broken = plugin.state === 'invalid'
  return <div className="plugin-gate"><div>
    <span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
    <h2>{tr(broken ? '插件还不能运行' : '启用前请确认')}</h2>
    {broken ? <ul>{plugin.problems.map((text) => <li key={text}>{text}</li>)}</ul> : <>
      <p>{tr(plugin.state === 'changed' ? '内容或权限已变化，需要重新确认才能运行。' : '启用后，它会获得下面列出的权限。只启用来源可信的插件，内容变化后会再次询问。')}</p>
      <Permissions plugin={plugin} />
      {phone ? <p>{tr('请在电脑上确认。')}</p> : <button type="button" className="primary" onClick={() => void enablePlugin(plugin, true).catch((e) => fail(problem(e)))}>{tr('启用')}</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div></div>
}
