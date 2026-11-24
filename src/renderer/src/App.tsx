import { useEffect, useCallback, type CSSProperties } from 'react'
import type { Entry } from '@core/types'
import { taskFinished } from '@core/fileTask'
import { FileCanvas } from './components/FileCanvas'
import { CanvasEngine } from './canvas/engine'
import { IpcSource } from './sources/ipcSource'
import { useUi } from './ui/store'
import { TopBar } from './ui/TopBar'
import { Icon } from './ui/Icon'
import { StatusPanel } from './ui/StatusPanel'
import { Preview } from './ui/Preview'
import { PathBar } from './ui/PathBar'
import { Toast } from './ui/Toast'
import { FileTask } from './ui/FileTask'
import { RenameBox } from './ui/RenameBox'
import { CodeView } from './ui/CodeView'
import { move, undoLatest, resetFileHistory, newFolderHere, newFile, copyFiles, pasteFiles, trash, contextMenu, arrangeMenu, toast } from './ui/ops'
import { updatePreview } from './ui/previewChanges'
import { connectAgentStore, useAgent } from './agent/store'
import { AgentWorkspace, AgentCanvasReview } from './agent/AgentWorkspace'

export const source = new IpcSource()
export let engine: CanvasEngine | null = null

export function App() {
  const root = useUi(s => s.root)
  const preview = useUi(s => s.preview)
  const set = useUi(s => s.set)
  const workspaceView = useAgent(s => s.view)
  const sidebarWidth = useAgent(s => s.sidebarWidth)
  const sessionsOpen = useAgent(s => s.drawer)

  useEffect(() => connectAgentStore(() => { void engine?.refreshLoaded() }), [])
  useEffect(() => { useAgent.getState().setReviewing(false) }, [root?.path])

  const canvasCallbacks: import('./canvas/engine').Callbacks = {
      onPath: (path: import('./canvas/engine').Node[]) => set({ crumbs: path.map(n => ({ id: n.id, name: n.name, path: n.entry?.path })) }),
      onNavigation: navigation => set({ navigation }),
      onLayoutEdit: layoutEdit => set({ layoutEdit }),
      onStats: stats => set({ stats }),
      onOpen: (files, index) => set({ preview: { files, index } }),
      onSelect: selected => set({ selected, inspectorOpen: !!selected && selected.path === useUi.getState().selected?.path && useUi.getState().inspectorOpen }),
      onEntryChange: (previous, current) => {
        const preview = useUi.getState().preview
        const updated = updatePreview(preview, previous, current)
        if (updated !== preview) set({ preview: updated })
      },
      onMove: (file, dest) => { void move(file, dest) },
      onContextMenu: ctx => { void contextMenu(ctx) },
      onArrangeMenu: ctx => { void arrangeMenu(ctx) },
      onNotice: text => toast(text, { kind: 'bad' }),
      onFocus: entry => set({ codeFocus: entry }),
    }
  const onCanvasReady = useCallback((e: CanvasEngine) => {
    try { e.wheelMode = (localStorage.getItem('wheelMode') as typeof e.wheelMode) || 'auto' } catch { /* 无存储 */ }
    engine = e
    e.bottomInset = useAgent.getState().view === 'canvas' ? 175 : 0
    let alive = true
    source.root().then(r => { if (alive && r) { set({ root: r }); e.setRoot(r) } })
    const onFocus = () => { if (!useUi.getState().renaming) void e.refreshLoaded() }
    window.addEventListener('focus', onFocus)
    return () => { alive = false; window.removeEventListener('focus', onFocus); engine = null }
  }, [set])

  // 预览或路径输入打开时画布不响应键盘
  const pathEditing = useUi(s => s.pathEditing)
  const renaming = useUi(s => s.renaming)
  const codeFocus = useUi(s => s.codeFocus)
  const fileBusy = useUi(s => s.fileBusy || !!s.fileTask && !taskFinished(s.fileTask))
  useEffect(() => { if (engine) engine.keyboardEnabled = workspaceView !== 'conversation' && !sessionsOpen && !preview && pathEditing === null && !renaming && !codeFocus && !fileBusy }, [preview, pathEditing, renaming, codeFocus, fileBusy, workspaceView, sessionsOpen])
  useEffect(() => { if (engine) engine.updatesPaused = !!renaming || fileBusy }, [renaming, fileBusy])
  useEffect(() => { resetFileHistory() }, [root?.path])

  // ⌘Z 撤销；⇧⌘N 在当前位置新建文件夹
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]')) return
      const st = useUi.getState()
      if (useAgent.getState().view === 'conversation' || useAgent.getState().drawer || st.preview || st.renaming || st.codeFocus || st.fileBusy || (st.fileTask && !taskFinished(st.fileTask)) || st.pathEditing !== null || !st.root || engine?.layoutEditor.interacting) return
      const k = e.key.toLowerCase()
      const mod = e.metaKey || e.ctrlKey, selected = st.selected
      const dir = selected?.kind === 'dir' ? selected : engine?.currentDir()
      const editable = selected && selected.path !== st.root.path
      if ((window.desktop.platform === 'darwin' ? e.metaKey && k === 'backspace' : k === 'delete') && editable) { e.preventDefault(); void trash(selected); return }
      if (k === 'f2' && editable) { e.preventDefault(); st.set({ renaming: { path: selected.path, name: selected.name, kind: selected.kind, created: false } }); return }
      if (!mod) return
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); void undoLatest() }
      else if (k === 'n') { e.preventDefault(); if (e.shiftKey) void newFolderHere(); else if (dir) void newFile(dir) }
      else if (k === 'c' && selected && (e.altKey || (window.desktop.platform !== 'darwin' && e.shiftKey))) { e.preventDefault(); void window.desktop.copyText(selected.path).then(() => toast('已复制路径')) }
      else if ((k === 'c' || k === 'x') && editable) { e.preventDefault(); void copyFiles(selected, k === 'x' ? 'cut' : 'copy') }
      else if (k === 'v' && dir) { e.preventDefault(); void pasteFiles(dir) }
      else if (k === 'r') { e.preventDefault(); void engine?.refreshLoaded() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openRoot = (r: Entry) => { set({ root: r, preview: null }); engine?.setRoot(r) }
  const pick = async () => {
    const r = await window.desktop.pickRoot()
    if (r) openRoot(r)
  }

  return (
    <main className={'workspace-root workspace-' + workspaceView} style={{ '--agent-width': `${sidebarWidth}px` } as CSSProperties}>
      <div className="canvas-surface">
      <FileCanvas id="stage" source={source} callbacks={canvasCallbacks} onReady={onCanvasReady} />
      {root ? (
        <div className={codeFocus ? 'hud-hidden' : ''}>
          <StatusPanel onPick={pick} />
        </div>
      ) : (
        <div className="empty">
          <div className="empty-map"><Icon name="map" size={46} /></div>
          <span className="empty-eyebrow">文件，也可以这样浏览</span>
          <h1>把文件夹，打开成一张地图。</h1>
          <p>放大探索里面的文件，缩小看回整个世界。<br />照片、视频和文档，都在它们原来的位置。</p>
          <PathBar initial="~/" mode="root" inline onClose={() => {}} onRoot={openRoot} />
          <div className="or">或</div>
          <button type="button" className="primary" onClick={pick}>浏览选择文件夹…</button>
        </div>
      )}
      <CodeView />
      <RenameBox />
      <Toast onUndo={() => void undoLatest()} />
      <FileTask />
      <AgentCanvasReview />
      </div>
      <TopBar onPick={pick} onRoot={openRoot} />
      <AgentWorkspace />
      {preview && (
        <Preview
          files={preview.files}
          index={preview.index}
          source={source}
          onIndex={i => { set({ preview: { ...preview, index: i } }); engine?.selectEntry(preview.files[i]) }}
          onClose={() => set({ preview: null })}
        />
      )}
    </main>
  )
}
