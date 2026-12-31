import { useEffect, useRef } from 'react'
import { Ellipsis, LayoutGrid, Puzzle } from 'lucide-react'
import type { ProjectItem } from '@core/projects'
import type { PluginInfo, PluginPage, ProjectKind } from '@core/plugins'
import type { Entry, MenuItem } from '@core/types'
import { useT } from '../preferences/i18n'
import { host, phone } from '../sources/runtime'
import { useMobile } from '../mobile/nav'
import { showPopup } from '../ui/CanvasMenu'
import { toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { ownAction, problem } from '../plugins/AppLayer'
import { PageNotes, PagePlace } from '../plugins/PluginLayer'
import { PluginIcon, tintOf } from '../plugins/look'
import { usePluginOffers } from '../plugins/Offers'
import { showPlugins, usePlugins } from '../plugins/store'
import { usePage } from '../plugins/usePage'
import { WorkspaceTabs } from '../workbench/WorkspaceTabs'
import { enterProject, leaveProject, openItem, setContext, setItems, useProjectTabs } from './tabs'
import '../plugins/plugins.css'
import '../plugins/apps.css'
import './projects.css'

/** The page of a plugin in place of the canvas. It belongs to the project that is open and ends with it. */
export function ProjectPage({ root, plugin, visible }: { root: Entry; plugin: PluginInfo; visible: boolean }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null), at = useProjectTabs((s) => s.root === root.path ? s.at : null)
  const page = usePage(place, { id: root.path, plugin: plugin.key, visible, open: () => window.desktop.plugins.openProject(phone),
    ui: (method: string, args: any[], page: PluginPage) => method === 'tabs.set' ? setItems(root.path, args[0]) : method === 'tabs.open' ? openItem(args[0]) : method === 'agent.context' ? setContext(root.path, args[0]) : ownAction(root.path, plugin, page, method, args) })
  const { reload, link, state } = page
  useEffect(() => { enterProject(root.path); return () => leaveProject(root.path) }, [root.path])
  useEffect(() => { useProjectTabs.setState({ reload }) })
  // A page that starts asks by itself. Later it is told.
  useEffect(() => { if (state === 'ready') link.current?.send('tab', { id: at }) }, [at, state])
  return <section className="project-page" hidden={!visible} aria-label={root.name} style={tintOf(plugin)}>
    <div className="plugin-app-main"><PageNotes page={page} /><PagePlace place={place} page={page} title={root.name}>{!phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button>}</PagePlace></div>
  </section>
}

/** In the row of tabs: first the whole of the project, then what is open of it, together with files and the browser. */
export function ProjectBar({ root, plugin, kind }: { root: Entry; plugin: PluginInfo; kind: ProjectKind }) {
  const tr = useT(), mobile = useMobile(), status = usePlugins((s) => s.status[plugin.key]), { at, open } = useProjectTabs()
  const front = useUi((s) => !s.preview && s.browser !== 'visible')
  const more = async (event: React.MouseEvent) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const items: MenuItem[] = [{ id: 'refresh', label: tr('重新载入') },
      ...(phone ? [] : [{ type: 'separator' as const }, ...(status?.backend === 'failed' ? [{ id: 'resume', label: tr('启动后台') }] : []), { id: 'reveal', label: tr(host.platform === 'darwin' ? '在 Finder 中打开' : '在资源管理器中打开') }, { id: 'details', label: tr('详情与权限') }])]
    const id = await showPopup(items, left, bottom, { title: root.name, label: '项目操作' })
    const act = (work: Promise<unknown>) => void work.catch((error) => toast(problem(error), { kind: 'bad' }))
    if (id === 'refresh') useProjectTabs.getState().reload?.()
    if (id === 'resume') act(window.desktop.plugins.backend(plugin.key, true))
    if (id === 'reveal') act(window.desktop.agent.openDirectory({ project: root.path }))
    if (id === 'details') showPlugins(plugin.key)
  }
  return <>
    {mobile ? <strong className="project-title">{open.find((t) => t.id === at)?.name ?? root.name}</strong>
      : <button type="button" className="project-home" style={tintOf(plugin)} aria-current={front && at === null ? 'page' : undefined} title={root.name} onClick={() => openItem(null)}>
        {kind.tabs ? <LayoutGrid /> : <PluginIcon plugin={plugin} />}<span>{kind.tabs ?? root.name}</span></button>}
    <WorkspaceTabs root={root} />
    <button type="button" title={tr('更多')} aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button>
  </>
}

/** A project whose plugin is not here, or is off: it opens as a folder, and says what is missing. */
export function MissingPlugin({ item }: { item: ProjectItem }) {
  const tr = useT(), plugin = usePlugins((s) => s.list.find((p) => p.id === item.plugin)), offer = usePluginOffers().find((o) => o.id === item.plugin && !o.installed)
  return <div className="plugin-note" role="status"><Puzzle />{(plugin ? tr('这个项目要用插件「{name}」打开，它现在没有启用。') : tr('这个项目要用插件「{name}」打开，这台电脑上还没有。')).replace('{name}', plugin?.manifest?.name ?? (offer ? tr(offer.name) : item.plugin!))}
    {plugin && !phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('查看插件')}</button>}
    {!plugin && offer && <button type="button" onClick={() => showPlugins(undefined, offer.id)}>{tr('安装')}</button>}</div>
}
