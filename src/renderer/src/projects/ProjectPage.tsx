import { useRef } from 'react'
import { Ellipsis, Files, Puzzle } from 'lucide-react'
import type { ProjectItem } from '@core/projects'
import type { PluginInfo, PluginPage } from '@core/plugins'
import type { Entry, MenuItem } from '@core/types'
import { useT } from '../preferences/i18n'
import { host, phone } from '../sources/runtime'
import { showPopup } from '../ui/CanvasMenu'
import { toast } from '../ui/ops'
import { ownAction, problem } from '../plugins/AppLayer'
import { PageNotes, PagePlace } from '../plugins/PluginLayer'
import { PluginIcon, tintOf } from '../plugins/look'
import { usePluginOffers } from '../plugins/Offers'
import { showPlugins, usePlugins } from '../plugins/store'
import { usePage } from '../plugins/usePage'
import { useProjects } from './store'
import '../plugins/plugins.css'
import '../plugins/apps.css'
import './projects.css'

/** The page of a plugin in place of the canvas. It belongs to the project that is open and ends with it. */
export function ProjectPage({ root, plugin, visible, tools }: { root: Entry; plugin: PluginInfo; visible: boolean; /** Buttons of the workspace, such as the one for the conversation. */ tools?: React.ReactNode }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null), status = usePlugins((s) => s.status[plugin.key])
  const page = usePage(place, { id: root.path, plugin: plugin.key, visible, open: () => window.desktop.plugins.openProject(phone), ui: (method: string, args: any[], page: PluginPage) => ownAction(root.path, plugin, page, method, args) })
  const more = async (event: React.MouseEvent) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const items: MenuItem[] = [{ id: 'refresh', label: tr('重新载入') }, { id: 'canvas', label: tr('查看项目文件') },
      ...(phone ? [] : [{ type: 'separator' as const }, ...(status?.backend === 'failed' ? [{ id: 'resume', label: tr('启动后台') }] : []), { id: 'reveal', label: tr(host.platform === 'darwin' ? '在 Finder 中打开' : '在资源管理器中打开') }, { id: 'details', label: tr('详情与权限') }])]
    const id = await showPopup(items, left, bottom, { title: root.name, label: '项目操作' })
    const act = (work: Promise<unknown>) => void work.catch((error) => toast(problem(error), { kind: 'bad' }))
    if (id === 'refresh') page.reload()
    if (id === 'canvas') useProjects.setState({ files: true })
    if (id === 'resume') act(window.desktop.plugins.backend(plugin.key, true))
    if (id === 'reveal') act(window.desktop.agent.openDirectory({ project: root.path }))
    if (id === 'details') showPlugins(plugin.key)
  }
  return <section className="project-page" hidden={!visible} aria-label={root.name} style={tintOf(plugin)}>
    <header className="wb-tab-row">
      {tools}
      <span className="project-mark"><PluginIcon plugin={plugin} /></span><strong>{root.name}</strong>
      <button type="button" title={tr('查看项目文件')} aria-label={tr('查看项目文件')} onClick={() => useProjects.setState({ files: true })}><Files /></button>
      <button type="button" title={tr('更多')} aria-label={tr('更多')} aria-haspopup="menu" onClick={(e) => void more(e)}><Ellipsis /></button>
    </header>
    <div className="plugin-app-main"><PageNotes page={page} /><PagePlace place={place} page={page}>{!phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button>}</PagePlace></div>
  </section>
}

/** A project whose plugin is not here, or is off: it opens as a folder, and says what is missing. */
export function MissingPlugin({ item }: { item: ProjectItem }) {
  const tr = useT(), plugin = usePlugins((s) => s.list.find((p) => p.id === item.plugin)), offer = usePluginOffers().find((o) => o.id === item.plugin && !o.installed)
  return <div className="plugin-note" role="status"><Puzzle />{(plugin ? tr('这个项目要用插件「{name}」打开，它现在没有启用。') : tr('这个项目要用插件「{name}」打开，这台电脑上还没有。')).replace('{name}', plugin?.manifest?.name ?? (offer ? tr(offer.name) : item.plugin!))}
    {plugin && !phone && <button type="button" onClick={() => showPlugins(plugin.key)}>{tr('查看插件')}</button>}
    {!plugin && offer && <button type="button" onClick={() => showPlugins()}>{tr('安装')}</button>}</div>
}
