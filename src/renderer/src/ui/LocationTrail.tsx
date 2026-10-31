import { Fragment, type MouseEvent } from 'react'
import type { Crumb } from './store'
import { useUi } from './store'
import { engine } from '../App'
import { jumpToPath, toast } from './ops'
import { splitFilePath } from './pathSegments'
import { Icon } from './Icon'

/** One location trail; the ancestor menu also exposes paths outside the canvas root. */
export function LocationTrail({ crumbs, path, rootPath, disabled, onEdit, onRefresh, refreshing }: {
  crumbs: Crumb[]; path: string; rootPath: string; disabled: boolean
  onEdit: () => void; onRefresh: () => void; refreshing: boolean
}) {
  const visible = crumbs.length > 3 ? [crumbs[0], ...crumbs.slice(-2)] : crumbs
  const outer = splitFilePath(rootPath, window.desktop.platform === 'win32').slice(0, -1)
  const ancestors = async (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect(), active = engine
    const items = [
      ...outer.map(part => ({ name: part.name, path: part.path, id: undefined as number | undefined })),
      ...crumbs.slice(0, -1).map(crumb => ({ name: crumb.name, path: crumb.path, id: crumb.id })),
    ].reverse()
    try {
      const selected = await window.desktop.popupMenu([
        { id: 'path-label', label: path, enabled: false },
        { type: 'separator' },
        ...items.map((item, i) => ({ id: `ancestor:${i}`, label: item.name })),
        ...(items.length ? [{ type: 'separator' as const }] : []),
        { id: 'copy-path', label: '复制完整路径' },
        { id: 'edit-path', label: '输入路径…', accelerator: 'CmdOrCtrl+L' },
      ], Math.round(rect.left), Math.round(rect.bottom + 5))
      if (engine !== active || useUi.getState().root?.path !== rootPath) return
      if (selected === 'copy-path') { await window.desktop.copyText(path); toast('已复制完整路径', { kind: 'ok' }) }
      else if (selected === 'edit-path') onEdit()
      else if (selected?.startsWith('ancestor:')) {
        const item = items[Number(selected.slice(9))]
        if (item?.id !== undefined) active?.flyToId(item.id)
        else if (item?.path) await jumpToPath(item.path)
      }
    } catch { toast('无法打开路径菜单，请重试', { kind: 'bad' }) }
  }
  return <div className={'location-bar' + (crumbs.length > 1 ? ' nested' : '')} title={path}>
    <button type="button" className="icon-btn location-ancestors" aria-label="查看完整路径与上级目录" title="完整路径与上级目录" aria-haspopup="menu" disabled={disabled} onClick={event => void ancestors(event)}><Icon name="folder" size={16} /><Icon name="down" size={10} /></button>
    <nav id="crumbs" aria-label="当前位置">
      <span className="path-context">
        {outer.map(part => <Fragment key={part.path}>
          <button type="button" disabled={disabled} title={part.path} onClick={() => void jumpToPath(part.path)}><span>{part.name}</span></button>
          <span className="crumb-divider" aria-hidden="true"><Icon name="chevron" size={11} /></span>
        </Fragment>)}
      </span>
      {visible.map((crumb, i) => <Fragment key={crumb.id}>
        {i > 0 && <span className={'crumb-divider crumb-level-' + i} aria-hidden="true"><Icon name="chevron" size={11} /></span>}
        {i === 1 && crumbs.length > 3 && <span className="crumb-omitted" aria-hidden="true">…</span>}
        <button type="button" title={crumb.path ?? crumb.name} data-crumb-id={crumb.id} disabled={disabled}
          aria-current={i === visible.length - 1 ? 'location' : undefined}
          className={i === visible.length - 1 ? 'current' : 'crumb-parent crumb-level-' + i}
          onClick={() => engine?.flyToId(crumb.id)}><span>{crumb.name}</span></button>
      </Fragment>)}
    </nav>
    <div className="address-actions">
      <button type="button" className="icon-btn" aria-label="输入路径" title={`查看或输入完整路径（${window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'}L）`} disabled={disabled} onClick={onEdit}><Icon name="path" size={16} /></button>
      <button type="button" className="icon-btn" aria-label="刷新文件" title="刷新文件" disabled={refreshing} onClick={onRefresh}><Icon name="refresh" size={16} style={refreshing ? { opacity: .4 } : undefined} /></button>
    </div>
  </div>
}
