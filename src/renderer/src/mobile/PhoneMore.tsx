import { Blocks, ChevronRight, FolderOpen, Monitor, Paintbrush, Scan, Search } from 'lucide-react'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { showPopup } from '../ui/CanvasMenu'
import { host } from '../sources/runtime'
import { openProjectPath } from '../ui/ops'
import { useUi } from '../ui/store'
import { PluginIcon, tintOf } from '../plugins/look'
import { phoneApps } from '../plugins/SidebarPlugins'
import { pluginName, showApp, usePlugins } from '../plugins/store'
import { usePreferences } from '../preferences/store'
import { turn } from './nav'
import { ProjectTasks } from '../workbench/ProjectTasks'

const nameOf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path

/** What is neither a conversation nor a file: the project, its tasks, skills and how things look. */
export function PhoneMore({ paths, onRoot, openSkills, openSearch, openSettings }: {
  paths: string[]; onRoot: (entry: Entry) => void; openSkills: () => void; openSearch: () => void; openSettings: (section: 'general' | 'canvas') => void
}) {
  const tr = useT(), root = useUi(s => s.root), locale = usePreferences(s => s.locale), { list, status } = usePlugins(), apps = phoneApps(list)
  const change = async () => {
    const id = await showPopup([
      { id: 'title', label: tr('切换项目，电脑也会一起切换'), enabled: false }, { type: 'separator' },
      ...paths.map((path, i) => ({ id: String(i), label: nameOf(path) + (path === root?.path ? '  ✓' : '') })),
    ], 0, 0)
    const path = id === null ? undefined : paths[Number(id)]
    if (path && path !== root?.path) await openProjectPath(path, onRoot)
  }
  return <section className="phone-more" aria-label={tr('更多')}>
    <h1>{tr('更多')}</h1>
    <div className="phone-group">
      <button type="button" className="phone-project" onClick={() => void change()}><FolderOpen /><span><b>{root?.name ?? tr('没有打开项目')}</b><small>{tr('当前项目')}</small></span><em>{tr('切换')}</em><ChevronRight /></button>
    </div>
    <div className="phone-group">
      <div className="phone-jobs"><ProjectTasks /><ChevronRight /></div>
      <button type="button" disabled={!root} onClick={openSearch}><Search /><span>{tr('搜索项目')}</span><ChevronRight /></button>
      <button type="button" onClick={openSkills}><Blocks /><span>{tr('技能中心')}</span><ChevronRight /></button>
    </div>
    {!!apps.length && <div className="phone-group phone-plugins" role="group" aria-label={tr('插件')}>
      {apps.map(plugin => <button type="button" key={plugin.key} style={tintOf(plugin)} onClick={() => turn('in', () => showApp(plugin.key))}>
        <PluginIcon plugin={plugin} /><span>{pluginName(plugin, locale)}</span>{status[plugin.key]?.backend === 'running' && <i role="img" aria-label={tr('正在运行')} />}<ChevronRight /></button>)}
    </div>}
    <div className="phone-group">
      <button type="button" onClick={() => openSettings('general')}><Paintbrush /><span>{tr('外观与语言')}</span><ChevronRight /></button>
      <button type="button" onClick={() => openSettings('canvas')}><Scan /><span>{tr('无限画布')}</span><ChevronRight /></button>
    </div>
    <div className="phone-group"><div className="phone-line"><Monitor /><span>{tr('已连接电脑')}<small>{location.host}</small></span><i /></div></div>
    <p>{tr('手机和电脑看到的是同一个项目。要断开这台手机，在电脑的「设置 → 手机访问」里移除。')}</p>
  </section>
}
