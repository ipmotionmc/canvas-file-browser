import { useEffect, useState, type MouseEvent } from 'react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'
import { PathBar } from './PathBar'
import { newFolder, newFile, toast } from './ops'
import { FILE_TEMPLATES } from '@core/fileTemplates'
import { taskFinished } from '@core/fileTask'
import { Icon } from './Icon'
import { LocationTrail } from './LocationTrail'
import { WorkspaceControls } from '../agent/AgentWorkspace'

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
  const fileBusy = useUi(s => s.fileBusy || !!s.fileTask && !taskFinished(s.fileTask))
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
  const operationLocked = fileBusy || layoutEdit.busy || navigation.moving || pathLocked || editing !== null
  const editPath = () => set({ pathEditing: currentPath(), pathMode: 'go' })
  const create = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!dir || operationLocked) return
    const rect = event.currentTarget.getBoundingClientRect(), active = engine, originalRoot = root
    try {
      const id = await window.desktop.popupMenu([
        { id: 'destination', label: `新建到「${dir.name}」`, enabled: false },
        { type: 'separator' },
        { id: 'folder', label: '文件夹', accelerator: 'Shift+CmdOrCtrl+N' },
        { type: 'separator' },
        ...FILE_TEMPLATES.map(template => ({ id: template.id, label: template.label,
          ...(template.id === 'text' ? { accelerator: 'CmdOrCtrl+N' } : {}) })),
      ], Math.round(rect.left), Math.round(rect.bottom + 5))
      if (engine !== active || useUi.getState().root !== originalRoot) return
      if (id === 'folder') await newFolder(dir)
      else {
        const template = FILE_TEMPLATES.find(template => template.id === id)
        if (template) await newFile(dir, template.id)
      }
    } catch { toast('无法打开新建菜单，请重试', { kind: 'bad' }) }
  }

  return (
    <header id="topbar" className={(window.desktop.platform === 'darwin' ? 'mac ' : '') + (root ? 'has-root' : '')}>
      <div className="app-brand" title="素材画布"><Icon name="map" size={20} /><span>素材画布</span></div>
      {root && <>
        <nav className="history-nav" aria-label="浏览历史">
          <button className="icon-btn" aria-label="后退" title={`回到跳转前的位置（${window.desktop.platform === 'darwin' ? '⌘[' : 'Alt+←'}）`} disabled={!navigation.canBack || pathLocked} onClick={() => engine?.back()}><Icon name="back" size={17} /></button>
          <button className="icon-btn" aria-label="前进" title={`前进（${window.desktop.platform === 'darwin' ? '⌘]' : 'Alt+→'}）`} disabled={!navigation.canForward || pathLocked} onClick={() => engine?.forward()}><Icon name="forward" size={17} /></button>
        </nav>
        <div className="location-slot">
          {editing !== null && !preview ? (
            <PathBar initial={editing} mode={mode} onClose={() => set({ pathEditing: null })} onRoot={onRoot}
              onBrowse={mode === 'root' ? () => { set({ pathEditing: null }); onPick() } : undefined} />
          ) : <LocationTrail crumbs={crumbs} path={path} rootPath={root.path} disabled={pathLocked}
            onEdit={editPath} onRefresh={() => void refresh()} refreshing={refreshing} />}
        </div>
        <div className="top-actions">
          <div className="drag-modes" role="group" aria-label="拖动方式">
            <button type="button" className={layoutEdit.active ? 'active' : ''} disabled={operationLocked} aria-pressed={layoutEdit.active} title="拖动节点调整画布位置，文件路径不变" onClick={() => void engine?.setLayoutMode(true)}>自由摆放</button>
            <button type="button" className={!layoutEdit.active ? 'active move-files' : ''} disabled={operationLocked} aria-pressed={!layoutEdit.active} title="拖进文件夹会移动磁盘里的文件" onClick={() => void engine?.setLayoutMode(false)}>移动文件</button>
          </div>
          <span className="toolbar-divider" />
          <button type="button" className="toolbar-create" aria-label="新建文件或文件夹" aria-haspopup="menu" disabled={operationLocked} onClick={event => void create(event)} title={`新建文件或文件夹到「${path}」`}><Icon name="plus" size={16} /><span>新建</span><Icon name="down" size={10} /></button>
          <button type="button" className="toolbar-open" aria-label="打开其他文件夹" disabled={pathJumping || !!renaming || fileBusy} title="选择其他文件夹，打开为新的文件地图" onClick={onPick}><Icon name="folder" size={16} /><span>打开文件夹</span></button>
        </div>
      </>}
      <WorkspaceControls />
    </header>
  )
}
