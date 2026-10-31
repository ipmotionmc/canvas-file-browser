import { Fragment, useEffect, useState } from 'react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'
import { PathBar } from './PathBar'
import { newFolderHere, toast } from './ops'
import { Icon } from './Icon'
import { ClickablePath } from './ClickablePath'

const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'

export function TopBar({ onPick, onRoot }: { onPick: () => void; onRoot: (r: Entry) => void }) {
  const layoutEdit = useUi(s => s.layoutEdit)
  const crumbs = useUi(s => s.crumbs)
  const root = useUi(s => s.root)
  const editing = useUi(s => s.pathEditing)
  const mode = useUi(s => s.pathMode)
  const preview = useUi(s => s.preview)
  const navigation = useUi(s => s.navigation)
  const renaming = useUi(s => s.renaming)
  const pathJumping = useUi(s => s.pathJumping)
  const set = useUi(s => s.set)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async () => {
    if (!engine || refreshing) return
    setRefreshing(true)
    try { if (await engine.refreshLoaded()) toast('已刷新文件，保留当前视野。', { kind: 'ok' }) }
    finally { setRefreshing(false) }
  }

  const currentPath = () => {
    const p = [...crumbs].reverse().find(c => c.path)?.path ?? root?.path ?? ''
    return p && !p.endsWith('/') ? p + '/' : p
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().codeFocus || useUi.getState().renaming) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l' && !useUi.getState().preview) {
        e.preventDefault(); if (useUi.getState().root) set({ pathEditing: currentPath(), pathMode: 'go' })
      }
    }
    // 在画布上直接粘贴一个路径，也打开输入框
    const onPaste = (e: ClipboardEvent) => {
      const state = useUi.getState()
      if (state.pathEditing !== null || state.preview || state.codeFocus || state.renaming) return
      const target = e.target as HTMLElement | null
      if (target?.isContentEditable || target?.closest?.('input,textarea,select')) return
      const t = e.clipboardData?.getData('text')?.trim()
      if (!useUi.getState().root) return   // 空状态页有自己的输入框
      if (t && /^(\/|~|file:\/\/|[A-Za-z]:\\)/.test(t) && !t.includes('\n')) { e.preventDefault(); set({ pathEditing: t, pathMode: 'go' }) }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste) }
  })

  const visibleCrumbs = crumbs.length > 3 ? [crumbs[0], ...crumbs.slice(-2)] : crumbs
  return (
    <header id="topbar" className={window.desktop.platform === 'darwin' ? 'mac' : ''}>
      <div className="app-brand"><Icon name="map" size={22} /><span>素材画布<small>文件地图</small></span></div>
      {root && <nav className="history-nav" aria-label="浏览历史">
        <button className="icon-btn" aria-label="后退" title={`回到跳转前的位置（${window.desktop.platform === 'darwin' ? '⌘[' : 'Alt+←'}）`} disabled={!navigation.canBack} onClick={() => engine?.back()}><Icon name="back" size={17} /></button>
        <button className="icon-btn" aria-label="前进" title={`前进（${window.desktop.platform === 'darwin' ? '⌘]' : 'Alt+→'}）`} disabled={!navigation.canForward} onClick={() => engine?.forward()}><Icon name="forward" size={17} /></button>
      </nav>}
      {editing !== null && !preview && root ? (
        <PathBar initial={editing} mode={mode} onClose={() => set({ pathEditing: null })} onRoot={onRoot}
          onBrowse={mode === 'root' ? () => { set({ pathEditing: null }); onPick() } : undefined} />
      ) : (
        <div className="location-stack">
        <nav id="crumbs" aria-label="当前位置">
          {root && visibleCrumbs.map((c, i) => (
            <Fragment key={c.id}>
              {i > 0 && <Icon name="chevron" size={12} />}
              {i === 1 && crumbs.length > 3 && <span title={crumbs.slice(1, -2).map(c => c.name).join(' / ')}>…</span>}
              <button type="button" title={c.path ?? c.name} data-crumb-id={c.id} className={i === visibleCrumbs.length - 1 ? 'current' : ''} onClick={() => engine?.flyToId(c.id)}>
                {i === 0 && <Icon name="folder" size={15} />}{c.name}
              </button>
            </Fragment>
          ))}
        </nav>
        {root && <ClickablePath path={navigation.dir?.path ?? root.path} label="当前完整路径" compact crumbs={crumbs} />}
        </div>
      )}
      {root && <div className="top-actions">
        <button type="button" className="icon-btn" onClick={() => set({ pathEditing: currentPath(), pathMode: 'go' })} aria-label="输入路径" title={`输入路径（${MOD}L）`}><Icon name="path" /></button>
        <button type="button" className="icon-btn" disabled={refreshing} aria-label="刷新文件" title="刷新文件" onClick={() => void refresh()}><Icon name="refresh" style={refreshing ? { opacity: .4 } : undefined} /></button>
        <span className="toolbar-divider" />
        <div className="drag-modes" role="group" aria-label="拖动方式">
          <button type="button" className={layoutEdit.active ? 'active' : ''} disabled={layoutEdit.busy || navigation.moving || !!renaming || editing !== null} aria-pressed={layoutEdit.active} title="拖动节点调整画布位置，文件路径不变" onClick={() => void engine?.setLayoutMode(true)}>自由摆放</button>
          <button type="button" className={!layoutEdit.active ? 'active move-files' : ''} disabled={layoutEdit.busy || navigation.moving || !!renaming || editing !== null} aria-pressed={!layoutEdit.active} title="拖进文件夹会移动磁盘里的文件" onClick={() => void engine?.setLayoutMode(false)}>移动文件</button>
        </div>
        <button type="button" className="ghost create-folder" disabled={navigation.moving || pathJumping || !!renaming || editing !== null} onClick={() => void newFolderHere()} title={`在「${navigation.dir?.path ?? root.path}」中新建文件夹`}><Icon name="plus" size={16} /><span>新建文件夹<small>到 {navigation.dir?.name ?? root.name}</small></span></button>
        <button type="button" className="open-folder" disabled={pathJumping} title="选择一个文件夹，打开为新的文件地图" onClick={onPick}><Icon name="folder" size={16} />打开文件夹</button>
      </div>}
    </header>
  )
}
