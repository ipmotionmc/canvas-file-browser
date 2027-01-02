import { useRef, useState } from 'react'
import { Check, ChevronLeft, CodeXml, Download } from 'lucide-react'
import { addsOf, type PluginInfo } from '@core/plugins'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { openProjectPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { Gate, Install, ownAction, problem } from '../plugins/AppLayer'
import { PluginIcon, tintOf } from '../plugins/look'
import { PageNotes, PagePlace } from '../plugins/PluginLayer'
import { cameFrom, installedOf, pluginName, showPlugins, usePlugins } from '../plugins/store'
import { usePage } from '../plugins/usePage'
import { WorkspaceTabs } from '../workbench/WorkspaceTabs'
import '../plugins/plugins.css'
import '../plugins/apps.css'
import './projects.css'

/** What is being written, in use, beside the conversation that writes it. */
export function WrittenPage({ root, plugin, visible }: { root: Entry; plugin: PluginInfo; visible: boolean }) {
  /** The plugin it is for shows it. When that one is switched on, or is a new version, it starts again. */
  const around = usePlugins((s) => { const ids = addsOf(plugin.manifest!).map((p) => p.split('/')[0]); return s.list.filter((p) => ids.includes(p.id)).map((p) => [p.key, p.state, p.content].join()).join(' ') })
  const installed = usePlugins((s) => installedOf(s.list, plugin)), installing = usePlugins((s) => s.installing === plugin.key)
  return <section className="project-page written-page" hidden={!visible} aria-label={root.name} style={tintOf(plugin)}>
    {plugin.state === 'on' ? <Try key={around} plugin={plugin} visible={visible} /> : <Gate plugin={plugin} />}
    {installing && plugin.state === 'on' && <Install plugin={plugin} installed={installed} close={() => usePlugins.setState({ installing: undefined })} />}
  </section>
}
function Try({ plugin, visible }: { plugin: PluginInfo; visible: boolean }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null), id = 'try:' + plugin.key
  /** Something is open in it. A new version waits until it is closed, and comes by itself then. */
  const [using, use] = useState(false)
  const page = usePage(place, { id, plugin: plugin.key, visible, using, open: () => { use(false); return window.desktop.plugins.openApp(plugin.key, false) },
    ui: (method, args, page) => method === 'ui.dirty' ? use(!!args[0]) : ownAction(id, plugin, page, method, args) })
  return <div className="plugin-app-main"><PageNotes page={page} waiting={tr('有新版本了。关掉正在试的这一格就会更新。')} /><PagePlace place={place} page={page}><button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button></PagePlace></div>
}

/** In place of the folders: what it is, its files for whoever wants them, and the ways on. */
export function WrittenBar({ root, plugin, onRoot }: { root: Entry; plugin: PluginInfo; onRoot: (entry: Entry) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), list = usePlugins((s) => s.list), front = useUi((s) => !s.preview && s.browser !== 'visible')
  const from = cameFrom(root.path), installed = installedOf(list, plugin), same = !!installed && installed.content === plugin.content
  const act = (work: Promise<unknown>) => void work.catch((error) => toast(problem(error), { kind: 'bad' }))
  const show = () => { const { preview, browser, set } = useUi.getState(); if (preview || browser === 'visible') set({ preview: null, pathEditing: null, ...(browser === 'visible' && { browser: 'background' as const }) }) }
  return <>
    {from && <button type="button" className="written-back" title={tr('回到「{name}」').replace('{name}', from.name)} onClick={() => act(openProjectPath(from.path, onRoot))}><ChevronLeft /><span>{tr('回到「{name}」').replace('{name}', from.name)}</span></button>}
    <button type="button" className="project-home" style={tintOf(plugin)} aria-current={front ? 'page' : undefined} title={tr('在假的内容里用一用正在写的这个')} onClick={show}><PluginIcon plugin={plugin} /><span>{tr('试用')} · {pluginName(plugin, locale)}</span></button>
    <WorkspaceTabs root={root} />
    <button type="button" title={tr('看代码')} aria-label={tr('看代码')} onClick={() => { show(); usePlugins.setState({ code: root.path }) }}><CodeXml /></button>
    <button type="button" className="written-install" disabled={plugin.state !== 'on' || same} title={tr('复制到安装目录，用自己的数据运行')} onClick={() => { show(); usePlugins.setState({ installing: plugin.key }) }}>{same ? <Check /> : <Download />}<span>{tr(same ? '已安装' : installed ? '更新安装' : '安装')}</span></button>
  </>
}
/** Beside the files: back to what they make. */
export function WrittenReturn({ plugin }: { plugin: PluginInfo }) {
  const tr = useT()
  return <button type="button" className="wb-try" title={tr('在假的内容里用一用正在写的这个')} onClick={() => usePlugins.setState({ code: undefined })}><PluginIcon plugin={plugin} />{tr('试用')}</button>
}
