import { useEffect, useState } from 'react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'
import { PathBar } from './PathBar'
import { toast } from './ops'
import { Icon } from './Icon'
import { LocationTrail } from './LocationTrail'
import { WorkspaceControls } from '../agent/AgentWorkspace'

export function TopBar({ onPick, onRoot }: { onPick: () => void; onRoot: (r: Entry) => void }) {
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

  const dir = navigation.dir ?? root
  const path = dir?.path ?? ''
  const pathLocked = pathJumping || !!renaming
  const editPath = () => set({ pathEditing: currentPath(), pathMode: 'go' })

  // System v0.1: no full-width bar. Slot ① (where am I) floats top-left; workspace controls float top-right.
  // The rest of the window edge stays canvas; a thin strip keeps the window draggable.
  return (
    <>
      <div className="window-drag" aria-hidden="true" />
      <header id="topbar" className={(window.desktop.platform === 'darwin' ? 'mac ' : '') + (root ? 'has-root' : '')}>
        {root ? (
          <div className="place-island tool-surface">
            <nav className="history-nav" aria-label="浏览历史">
              <button className="icon-btn" aria-label="后退" title={`回到跳转前的位置（${window.desktop.platform === 'darwin' ? '⌘[' : 'Alt+←'}）`} disabled={!navigation.canBack || pathLocked} onClick={() => engine?.back()}><Icon name="back" size={17} /></button>
              <button className="icon-btn" aria-label="前进" title={`前进（${window.desktop.platform === 'darwin' ? '⌘]' : 'Alt+→'}）`} disabled={!navigation.canForward || pathLocked} onClick={() => engine?.forward()}><Icon name="forward" size={17} /></button>
            </nav>
            <span className="toolbar-divider" />
            <div className="location-slot">
              {editing !== null && !preview ? (
                <PathBar initial={editing} mode={mode} onClose={() => set({ pathEditing: null })} onRoot={onRoot}
                  onBrowse={mode === 'root' ? () => { set({ pathEditing: null }); onPick() } : undefined} />
              ) : <LocationTrail crumbs={crumbs} path={path} rootPath={root.path} disabled={pathLocked}
                onEdit={editPath} onRefresh={() => void refresh()} refreshing={refreshing} />}
            </div>
          </div>
        ) : <div className="app-brand" title="素材画布"><Icon name="map" size={20} /><span>素材画布</span></div>}
        <div className="workspace-island tool-surface"><WorkspaceControls /></div>
      </header>
    </>
  )
}
