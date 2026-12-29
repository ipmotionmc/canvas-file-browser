import { useT } from '../preferences/i18n'
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'
import { PathBar } from './PathBar'
import { newFolder, newFile, newPluginItem, toast, importFiles } from './ops'
import { nodeItems, noteItems, uploadItem } from './fileMenu'
import { pickFiles } from '../sources/phone'
import { addNode, type NodeKind } from '../workbench/mediaNode'
import { creators } from '../plugins/store'
import { FILE_TEMPLATES } from '@core/fileTemplates'
import { taskFinished } from '@core/fileTask'
import { Icon } from './Icon'
import { OriginButton } from '../workbench/SeedStudio'
import { LocationTrail } from './LocationTrail'
import { CornerUpLeft, LayoutGrid, List, Images, Scan, ChevronDown, Plus, Upload } from 'lucide-react'
import { isMobile } from '../mobile/nav'
import { desktop, native, host, phone } from '../sources/runtime'

const modes = [['canvas', '画布', Scan], ['grid', '网格', LayoutGrid], ['list', '列表', List], ['gallery', '图片墙', Images]] as const

export function TopBar({ onPick, onRoot, children }: { children: ReactNode; onPick: () => void; onRoot: (r: Entry) => void }) {
  const tr = useT()
  const view = useUi(s => s.mode)
  const layoutEdit = useUi(s => s.layoutEdit)
  const crumbs = useUi(s => s.crumbs)
  const root = useUi(s => s.root)
  const editing = useUi(s => s.pathEditing)
  const mode = useUi(s => s.pathMode)
  const preview = useUi(s => s.preview)
  const browsing = useUi(s => s.browser === 'visible')
  const active = preview?.files[preview.index]
  const media = active && ['image', 'video', 'audio'].includes(active.fileType ?? '')
  const navigation = useUi(s => s.navigation)
  const renaming = useUi(s => s.renaming)
  const pathJumping = useUi(s => s.pathJumping)
  const fileBusy = useUi(s => s.fileBusy || !!s.fileTask && !taskFinished(s.fileTask))
  const set = useUi(s => s.set)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async (silent = false) => {
    if (!engine || refreshing) return
    setRefreshing(true)
    try { if (await engine.refreshLoaded() && !silent) toast(tr('已刷新文件，保留当前视野。'), { kind: 'ok' }) }
    finally { setRefreshing(false); set({refresh: useUi.getState().refresh+1}) }
  }

  const currentPath = () => {
    const p = [...crumbs].reverse().find(c => c.path)?.path ?? root?.path ?? ''
    return p && !p.endsWith('/') ? p + '/' : p
  }

  useEffect(() => {
    if (browsing || preview) return
    const onKey = (e: KeyboardEvent) => {
      if (!document.getElementById('directory-bar')?.clientWidth) return
      if (useUi.getState().codeFocus || useUi.getState().renaming) return
      if (view !== 'canvas' && !e.defaultPrevented && !pathLocked && editing === null &&
          !(e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="menu"]')) {
        const mod = e.metaKey || e.ctrlKey
        if ((mod && ['[', ']'].includes(e.key)) || (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key))) {
          e.preventDefault()
          if (e.key === '[' || e.key === 'ArrowLeft') engine?.back()
          else engine?.forward()
        } else if ((e.metaKey || e.altKey) && e.key === 'ArrowUp' && crumbs.length > 1) {
          e.preventDefault()
          engine?.flyToId(crumbs[crumbs.length - 2].id)
        }
      }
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
  const tabEditing = useUi(s=>!!s.editingTab)
  const pathLocked = pathJumping || !!renaming || tabEditing
  const operationLocked = fileBusy || layoutEdit.busy || navigation.moving || pathLocked || editing !== null
  const editPath = () => set({ preview: null, pathEditing: currentPath(), pathMode: 'go' })
  const create = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!dir || operationLocked) return
    const rect = event.currentTarget.getBoundingClientRect(), active = engine, originalRoot = root
    try {
      const id = await host.popupMenu([
        { id: 'destination', label: tr('添加到') + ' · ' + dir.name, enabled: false },
        { type: 'separator' },
        ...(phone ? [{ id: uploadItem.id, label: tr(uploadItem.label) }, { type: 'separator' as const }] : []),
        ...nodeItems.map(item => ({ ...item, label: tr(item.label) })),
        ...(layoutEdit.active ? [{ type: 'separator' as const }, ...noteItems.map(item => ({ ...item, label: tr(item.label) }))] : []),
        { type: 'separator' },
        { id: 'folder', label: tr('文件夹'), accelerator: 'Shift+CmdOrCtrl+N' },
        ...(isMobile() ? [] : [{ type: 'separator' as const }]),
        ...(isMobile() ? [{ id: 'new-file', label: tr('文件'), submenu: [...FILE_TEMPLATES.map(template => ({ id: template.id, label: tr(template.label) })), ...creators()] }]
          : FILE_TEMPLATES.map(template => ({ id: template.id, label: tr(template.label),
          ...(template.id === 'text' ? { accelerator: 'CmdOrCtrl+N' } : {}) }))),
        ...(!isMobile() && creators().length ? [{ type: 'separator' as const }, ...creators()] : []),
      ], Math.round(rect.left), Math.round(rect.bottom + 5))
      if (engine !== active || useUi.getState().root !== originalRoot) return
      if (id && (preview || browsing)) set({ preview: null })
      if (id === 'upload') await importFiles(dir, await pickFiles())
      else if (id?.startsWith('add:')) await addNode(id.slice(4) as NodeKind, dir.path)
      else if (id?.startsWith('note:')) {
        if (view !== 'canvas') set({ mode: 'canvas' })
        active?.addNote(id === 'note:text' ? 'text' : 'section', dir.path)
      }
      else if (id === 'folder') await newFolder(dir)
      else if (id?.startsWith('plugin:')) await newPluginItem(dir, id)
      else {
        const template = FILE_TEMPLATES.find(template => template.id === id)
        if (template) await newFile(dir, template.id)
      }
    } catch { toast(tr('无法打开添加菜单，请重试'), { kind: 'bad' }) }
  }

  const [, sourceLabel, ViewIcon] = modes.find(([key]) => key === view)!
  const label = tr(sourceLabel)
  const chooseView = async (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    try {
      const choice = await host.popupMenu([
        ...modes.filter(([id]) => id !== 'canvas' || !isMobile()).map(([id, name]) => ({ id, label: tr(name) + (view === id ? '  ✓' : '') })),
        ...(view === 'canvas' ? [
          { type: 'separator' as const },
          { id: 'settings', label: tr('浏览设置') },
          { id: 'help', label: tr('浏览指南') },
        ] : []),
      ], Math.round(rect.left), Math.round(rect.bottom + 5))
      if (!choice || useUi.getState().root !== root) return
      engine?.closeReader()
      if (choice === 'settings' || choice === 'help') set({ preview: null, canvasPanel: choice, inspectorOpen: false })
      else {
        const next = modes.find(([key]) => key === choice)
        if (next) set({ preview: null, mode: next[0], canvasPanel: null })
      }
    } catch { toast('无法打开视图菜单，请重试', { kind: 'bad' }) }
  }

  if (!root || !dir) return null
  const editingPath = editing !== null && !preview && !browsing
  const showDirectory = () => { if (browsing || preview) set({ preview: null }) }
  const hasHistory = navigation.canBack || navigation.canForward || navigation.canReturnToOrigin
  return <>
    <div id="directory-bar" className={editingPath ? 'editing-path' : ''}>
      {editingPath ? (
        <PathBar initial={editing} mode={mode} onClose={() => set({ pathEditing: null })} onRoot={onRoot}
          onBrowse={mode === 'root' && (native || !desktop) ? () => { set({ pathEditing: null }); onPick() } : undefined} />
      ) : <>
        {hasHistory && (
          <nav className="history-nav" aria-label={tr('浏览历史')}>
            <button className="icon-btn" aria-label={tr('后退')} title={`回到跳转前的位置（${host.platform === 'darwin' ? '⌘[' : 'Alt+←'}）`}
              disabled={!navigation.canBack || pathLocked} onClick={() => { showDirectory(); engine?.back() }}>
              <Icon name="back" size={17} />
            </button>
            <button className="icon-btn" aria-label={tr('前进')} title={`前进（${host.platform === 'darwin' ? '⌘]' : 'Alt+→'}）`}
              disabled={!navigation.canForward || pathLocked} onClick={() => { showDirectory(); engine?.forward() }}>
              <Icon name="forward" size={17} />
            </button>
            {navigation.canReturnToOrigin && view === 'canvas' && <button className="return-origin"
              title={tr('回到查看第一份成果前的画布位置')} aria-label={tr('返回原位')} disabled={pathLocked}
              onClick={() => { showDirectory(); engine?.endDeliveryReview() }}><CornerUpLeft /></button>}
          </nav>
        )}
        <LocationTrail crumbs={crumbs} path={path} rootPath={root.path} disabled={pathLocked}
          onEdit={editPath} onRefresh={() => void refresh()} refreshing={refreshing} />
      </>}
    </div>
    {children}
    <span className="tab-divider" aria-hidden="true" />
    <button className="view-choice" title={label + ' ' + tr('· 切换视图与浏览设置')} aria-label={tr('当前视图 ·') + ' ' + label}
      aria-haspopup="menu" disabled={pathLocked || layoutEdit.busy} onClick={chooseView}>
      <ViewIcon /><span>{label}</span><ChevronDown />
    </button>
    {!desktop && <label className="upload" title={tr('上传文件')}><Upload/><input id="workspace-upload" hidden type="file" multiple aria-label={tr('上传文件')}
          disabled={operationLocked} onChange={e => { if (dir) void importFiles(dir, Array.from(e.target.files ?? [])); e.target.value = '' }}/></label>}
    <div className="create-actions">
      {media && <OriginButton key={active.path} entry={active} />}
      <button className="add-node" title={tr('添加图片、视频、音频或文件')} aria-label={tr('添加')} aria-haspopup="menu" disabled={operationLocked} onClick={create}>
        <Plus />{!media && <span>{tr('添加')}</span>}<ChevronDown />
      </button>
    </div>
  </>
}
