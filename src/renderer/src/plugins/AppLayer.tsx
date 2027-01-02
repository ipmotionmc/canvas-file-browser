import { useRef, useState } from 'react'
import { Check, UsersRound, ChevronLeft, Download, Ellipsis, ListTree, PencilLine, TriangleAlert, X } from 'lucide-react'
import { may, onlyAdds, type PluginInfo, type PluginPage } from '@core/plugins'
import type { Entry, MenuItem } from '@core/types'
import { goBack, useMobile } from '../mobile/nav'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { host, native, phone } from '../sources/runtime'
import { showPopup } from '../ui/CanvasMenu'
import { confirmed } from '../ui/confirm'
import { toast } from '../ui/ops'
import { Activity } from './Activity'
import { PluginIcon, tintOf } from './look'
import { Permissions } from './Permissions'
import { saveBlob } from './bridge'
import { PageNotes, PagePlace } from './PluginLayer'
import { appId, closeApp, enablePlugin, installedOf, installPlugin, markDirty, openSource, pluginName, showPlugins, sourceOf, usePlugins } from './store'
import { sharePlugin } from './SharePlugin'
import { lend } from './UsePlugin'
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
  const tr = useT(), mobile = useMobile(), locale = usePreferences((s) => s.locale)
  const list = usePlugins((s) => s.list), dev = plugin.scope === 'dev', installed = dev ? installedOf(list, plugin) : undefined, same = !!installed && installed.content === plugin.content
  /** Where it is changed: here, or in the source it was installed from. */
  const written = dev ? plugin : sourceOf(list, plugin)
  const dirty = usePlugins((s) => s.dirty.has(appId(plugin.key)))
  const [asking, ask] = useState(false)
  const [log, showLog] = useState(false), reload = useRef<() => void>(undefined)
  /** It is part of another plugin, and this page only tries it. */
  const around = onlyAdds(plugin.manifest) ? [...new Set(plugin.manifest!.extends!.map((e) => e.point.split('/')[0]))].map((id) => { const p = list.find((p) => p.id === id); return p ? pluginName(p, locale) : id }).join('、') : ''
  const name = pluginName(plugin, locale), status = usePlugins((s) => s.status[plugin.key])
  const close = async () => {
    if (usePlugins.getState().dirty.has(appId(plugin.key)) && !await confirmed({ title: tr('插件中有未保存的修改，仍要关闭吗？'), detail: name, action: tr('关闭') })) return
    if (mobile) goBack()
    closeApp(plugin.key)
  }
  const act = (work: Promise<unknown>) => void work.catch((error) => toast(problem(error), { kind: 'bad' }))
  const more = async (event: React.MouseEvent) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const running = status?.backend === 'running' || status?.backend === 'waiting'
    const items: MenuItem[] = [
      { id: 'refresh', label: tr('重新载入') },
      ...(mobile ? [{ id: 'history', label: tr('活动记录') }] : []),
      ...(!phone && may(plugin, 'backend') && plugin.state === 'on' ? [{ id: 'resume', label: tr(running ? '重启后台' : '启动后台') }, ...(running ? [{ id: 'others', label: tr('停止后台') }] : [])] : []),
      ...(!phone ? [{ type: 'separator' as const }, ...(native ? [{ id: 'enter', label: tr(dev ? '打开源码目录' : '打开插件文件夹') }] : []), ...(dev && native && plugin.state === 'on' ? [{ id: 'browser', label: tr('在内置浏览器里打开') }] : []), { id: 'details', label: tr('详情与权限') }] : []),
    ]
    const id = await showPopup(items, left, bottom, { title: name, label: '插件操作' })
    if (id === 'refresh') reload.current?.()
    if (id === 'history') showLog(true)
    if (id === 'resume') act(window.desktop.plugins.backend(plugin.key, true))
    if (id === 'others') act(window.desktop.plugins.backend(plugin.key, false))
    if (id === 'enter') act(window.desktop.agent.openDirectory({ project: plugin.source ?? plugin.dir }))
    if (id === 'browser') act(window.desktop.plugins.devUrl(plugin.key).then(async (url) => { if (url) await window.desktop.browser.run({ kind: 'open', url }) }))
    if (id === 'details') showPlugins(plugin.key)
  }
  return <section className="plugin-app" hidden={!visible} aria-label={name} style={tintOf(plugin)}>
    {mobile ? <header className="phone-bar"><button type="button" className="phone-back" aria-label={tr('返回')} onClick={goBack}><ChevronLeft /></button><div><h2>{name}</h2></div>
      <button type="button" aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button></header>
      : <header><span className="plugin-mark"><PluginIcon plugin={plugin} /></span><strong>{name}{dev && <em className="plugin-dev">{tr('开发版')}</em>}{around && <small>{tr('用在「{name}」里').replace('{name}', around)}</small>}</strong>
        {status?.backend === 'failed' && <button type="button" className="plugin-down" onClick={() => showLog(true)}><TriangleAlert />{tr('后台已停止')}</button>}
        {written && !phone && <button type="button" title={tr('把源码作为项目打开，在里面和 Agent 一起改')} onClick={() => act(openSource(written.source!, onRoot))}><PencilLine />{tr('修改')}</button>}
        {dev && !phone && <button type="button" className="plugin-install" aria-pressed={asking} disabled={plugin.state !== 'on' || same} title={tr('复制到安装目录，用自己的数据运行')} onClick={() => ask(!asking)}>{same ? <Check /> : <Download />}{tr(same ? '已安装' : installed ? '更新安装' : '安装')}</button>}
        {native && plugin.state === 'on' && plugin.manifest?.app && <button type="button" className="plugin-icon" title={tr('分享给同事')} aria-label={tr('分享给同事')} onClick={() => sharePlugin(plugin)}><UsersRound /></button>}
        <button type="button" className="plugin-icon" aria-pressed={log} title={tr('活动记录')} aria-label={tr('活动记录')} onClick={() => showLog(!log)}><ListTree /></button>
        <button type="button" className="plugin-icon" title={tr('更多')} aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button>
        <button type="button" className="plugin-icon" title={tr('关闭')} aria-label={tr('关闭')} onClick={() => void close()}><X /></button>
      </header>}
    <div className="plugin-app-body">
      {/* What nobody saved yet is still on the page, so it goes only once that is done. */}
      {plugin.state === 'on' || dirty ? <AppFrame plugin={plugin} visible={visible} reload={reload} /> : <Gate plugin={plugin} />}
      {asking && !same && <Install plugin={plugin} installed={installed} close={() => ask(false)} />}
      {log && <Activity plugin={plugin} close={() => showLog(false)} />}
    </div>
  </section>
}

function AppFrame({ plugin, visible, reload }: { plugin: PluginInfo; visible: boolean; reload: React.RefObject<(() => void) | undefined> }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null)
  const page = usePage(place, { id: appId(plugin.key), plugin: plugin.key, visible, open: () => window.desktop.plugins.openApp(plugin.key, phone), ui: (method, args, page) => ownAction(appId(plugin.key), plugin, page, method, args) })
  reload.current = page.reload
  return <div className="plugin-app-main"><PageNotes page={page} />
    <PagePlace place={place} page={page}>{!phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button>}</PagePlace></div>
}
/** What such a page may ask the window to do. None of it touches the open project. */
export async function ownAction(id: string, plugin: PluginInfo, page: PluginPage, method: string, [value, kind]: any[]) {
  switch (method) {
    case 'ui.toast': return toast(value, { kind: kind ?? 'ok' })
    case 'ui.dirty': return markDirty(id, value)
    case 'ui.copy': return host.copyText(value)
    case 'ui.browse':
      if (!may(usePlugins.getState().list.find((p) => p.key === plugin.key) ?? plugin, 'network')) throw Error('插件没有访问网络的权限')
      if (!native) return void open(value, '_blank', 'noopener')
      return void await window.desktop.browser.run({ kind: 'open', url: value })
    case 'plugins.use': return lend(plugin, page.token, value, kind)
    case 'ui.export': {
      const response = await fetch(page.base + 'file/' + String(value).split('/').map(encodeURIComponent).join('/'))
      if (!response.ok) throw Error('找不到文件')
      return saveBlob(await response.blob(), String(value).split('/').at(-1)!)
    }
  }
}

/** Before a copy of it is installed: all it will be able to do there, and what is new about that. */
function Install({ plugin, installed, close }: { plugin: PluginInfo; installed?: PluginInfo; close: () => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), [busy, setBusy] = useState(false), [error, fail] = useState('')
  const install = async () => {
    setBusy(true)
    fail('')
    try { await installPlugin(plugin); close(); toast(tr(plugin.manifest?.app ? '已安装。侧边栏里没有「开发版」标记的就是它。' : '已安装。在它扩展的插件里就能用，源码可以从列表里移除。'), { kind: 'ok' }) } catch (error) { fail(problem(error)) } finally { setBusy(false) }
  }
  return <div className="plugin-gate plugin-installing" role="dialog" aria-label={tr('安装')} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}><div>
    <span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
    <h2>{tr(installed ? '更新「{name}」' : '安装「{name}」').replace('{name}', pluginName(plugin, locale))}</h2>
    {installed && installed.from !== plugin.key && <p className="plugin-alert"><TriangleAlert />{tr('已安装的「{name}」不是从这个源码安装的，它的数据会交给这个插件。').replace('{name}', pluginName(installed, locale))}</p>}
    <p>{installed ? tr('用开发版 {new} 替换已安装的 {old}，已安装插件的数据会保留。').replace('{new}', plugin.manifest?.version ?? '').replace('{old}', installed.manifest?.version ?? '') : tr('安装后它从安装目录运行，用自己的数据，和开发版分开。')}</p>
    <h3>{tr('它会获得这些权限')}</h3>
    <Permissions plugin={plugin} before={installed} />
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" onClick={close}>{tr('取消')}</button><button type="button" className="primary" autoFocus disabled={busy} onClick={() => void install()}>{tr(installed ? '更新安装' : '安装')}</button></footer>
  </div></div>
}
/** Instead of the page while it may not run: what it wants, or what is wrong with it. */
function Gate({ plugin }: { plugin: PluginInfo }) {
  const tr = useT(), [error, fail] = useState(''), [auto, setAuto] = useState(false), broken = plugin.state === 'invalid', writing = plugin.scope === 'dev' && plugin.permissions.length > 0
  return <div className="plugin-gate"><div>
    <span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
    <h2>{tr(broken ? '插件还不能运行' : '启用前请确认')}</h2>
    {broken ? <ul>{plugin.problems.map((text) => <li key={text}>{text}</li>)}</ul> : <>
      <p>{tr(plugin.state === 'changed' ? '内容或权限已变化，需要重新确认才能运行。' : '启用后，它会获得下面列出的权限。只启用来源可信的插件，内容变化后会再次询问。')}</p>
      <Permissions plugin={plugin} />
      {writing && <p>{tr('开发期间，Agent 改动的代码会直接以这些权限运行，不会逐条询问。')}</p>}
      {writing && plugin.permissions.includes('process') && !phone && <label><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /><span>{tr('它能运行本机程序，所以每次改动都要确认。勾选后不再确认。')}</span></label>}
      {phone ? <p>{tr('请在电脑上确认。')}</p> : <button type="button" className="primary" onClick={() => void enablePlugin(plugin, true, auto).catch((e) => fail(problem(e)))}>{tr('启用')}</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div></div>
}
