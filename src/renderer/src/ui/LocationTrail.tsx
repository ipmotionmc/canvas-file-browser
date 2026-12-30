import { useT } from '../preferences/i18n'
import { host, desktop } from '../sources/runtime'
import { showPopup } from './CanvasMenu'
import { Fragment, type MouseEvent } from 'react'
import type { Crumb } from './store'
import { useUi } from './store'
import { engine } from '../App'
import { jumpToPath, toast } from './ops'
import { splitFilePath } from './pathSegments'
import { ChevronDown, Folder } from 'lucide-react'

/** One location trail; the ancestor menu also exposes paths outside the canvas root. */
export function LocationTrail({ crumbs, path, rootPath, disabled, onEdit, onRefresh, refreshing }: {
  crumbs: Crumb[]; path: string; rootPath: string; disabled: boolean
  onEdit: () => void; onRefresh: () => void; refreshing: boolean
}) {
  const tr = useT()
  const current = crumbs.at(-1)
  const covered = useUi(s => !!s.preview || s.browser === 'visible')
  const visit = (crumb?: Crumb) => {
    if (covered) useUi.getState().set({ preview: null })
    // Returning from a preview must not refit the camera to the directory.
    if (crumb && (!covered || crumb !== current)) engine?.flyToId(crumb.id)
  }
  const outer = desktop ? splitFilePath(rootPath, host.platform === 'win32').slice(0, -1) : []
  const ancestors = async (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect(), active = engine
    const history = event.currentTarget.closest('#directory-bar')?.querySelector<HTMLElement>('.history-nav')
    const { navigation, mode } = useUi.getState()
    const historyItems = history?.offsetWidth === 0 ? [
      { id: 'back', label: tr('后退'), enabled: navigation.canBack },
      { id: 'forward', label: tr('前进'), enabled: navigation.canForward },
      ...(navigation.canReturnToOrigin && mode === 'canvas' ? [{ id: 'origin', label: tr('返回原位') }] : []),
      { type: 'separator' as const },
    ] : []
    const items = [
      ...outer.map(part => ({ name: part.name, path: part.path, id: undefined as number | undefined })),
      ...crumbs.slice(0, -1).map(crumb => ({ name: crumb.name, path: crumb.path, id: crumb.id })),
    ].reverse()
    try {
      const selected = await showPopup([
        { id: 'path-label', label: path, enabled: false },
        { type: 'separator' },
        ...historyItems,
        ...items.map((item, i) => ({ id: `ancestor:${i}`, label: item.name })),
        ...(items.length ? [{ type: 'separator' as const }] : []),
        { id: 'refresh', label: tr('刷新文件'), enabled: !refreshing },
        { id: 'copy-path', label: tr('复制完整路径') },
        { id: 'edit-path', label: tr('输入路径…'), accelerator: 'CmdOrCtrl+L' },
      ], Math.round(rect.left), Math.round(rect.bottom + 5))
      if (engine !== active || useUi.getState().root?.path !== rootPath) return
      if (selected === 'copy-path') { await host.copyText(path); toast(tr('已复制完整路径'), { kind: 'ok' }) }
      else if (selected === 'refresh') onRefresh()
      else if (selected === 'edit-path') onEdit()
      else if (selected === 'back') { visit(); active?.back() }
      else if (selected === 'forward') { visit(); active?.forward() }
      else if (selected === 'origin') { visit(); active?.endDeliveryReview() }
      else if (selected?.startsWith('ancestor:')) {
        const item = items[Number(selected.slice(9))]
        if (item?.id !== undefined) visit(crumbs.find(c => c.id === item.id))
        else if (item?.path) await jumpToPath(item.path)
      }
    } catch { toast('无法打开路径菜单，请重试', { kind: 'bad' }) }
  }
  return <div className="location-bar" data-active={!covered} title={path}>
    <nav id="crumbs" aria-label={tr('当前位置')}>
      {crumbs.slice(0, -1).map(crumb => <Fragment key={crumb.id}>
        <button className="crumb-parent" type="button" title={crumb.path} data-crumb-id={crumb.id}
          disabled={disabled} onClick={() => visit(crumb)}><span>{crumb.name}</span></button>
        <span className="crumb-divider">/</span>
      </Fragment>)}
      <button type="button" title={path} data-crumb-id={current?.id} disabled={disabled} aria-current={covered ? undefined : "location"} aria-label={covered ? tr('返回工作区') : undefined}
        className="current" onClick={() => visit(current)}>
        <Folder /><span>{current?.name ?? path}</span>
      </button>
    </nav>
    <button type="button" className="location-ancestors" aria-label={tr('查看完整路径与上级目录')} title={tr('路径、上级目录与刷新')}
      aria-haspopup="menu" disabled={disabled} onClick={ancestors}><ChevronDown /></button>
  </div>
}
