import { useT } from './preferences/i18n'
import { usePreferences } from './preferences/store'
import { useEffect, useCallback, useState, useRef } from 'react'
import type { Entry } from '@core/types'
import { agentBusy } from '@core/agent'
import { sessionProject } from './workbench/sessionProjects'
import { taskFinished } from '@core/fileTask'
import { canPublish, isPage } from '@core/works'
import { FileCanvas } from './components/FileCanvas'
import { CanvasEngine } from './canvas/engine'
import { directorySource as source, desktop, native, host, initialProject, assetRoot, phone } from './sources/runtime'
import { desktopRecording, observeWork } from './recording/desktop'
import { RecordingControls } from './recording/RecordingControls'
import { isMobile } from './mobile/nav'
import { ProjectPicker } from './workbench/ProjectPicker'
import { hoverConversation } from './workbench/agentReference'
import { connectProjectMemory } from './workbench/projectMemory'
import { Workbench } from './workbench/Workbench'
import { openNode, settleComposer, tapNode } from './workbench/mediaNode'
import { CanvasNodeTools } from './workbench/SeedStudio'
import { useUi } from './ui/store'
import { Icon } from './ui/Icon'
import { StatusPanel } from './ui/StatusPanel'
import { PathBar } from './ui/PathBar'
import { RenameBox } from './ui/RenameBox'
import { UpdateNotice } from './preferences/UpdateNotice'
import { UsageNotice } from './preferences/UsageReports'
import { CodeView } from './ui/CodeView'
import { move, dissolve, undoLatest, redoLatest, clearFileRedo, resetFileHistory, newFolderHere, newFile, copyFiles, pasteFiles, trash, contextMenu, addAt, toast, readyToFollow } from './ui/ops'
import { updatePreview } from './ui/previewChanges'
import { connectAgentStore, useAgent } from './agent/store'
import { watchSlow } from './diagnostics'
import { connectCanvas } from './agentCanvas/connect'
import { useProjectKind } from './projects/store'
import { AgentCursors } from './agentCanvas/AgentCursors'

export { source }
export let engine: CanvasEngine | null = null

export function App() {
  useEffect(() => { if (native) window.desktop.updates.mounted() }, [])
  useEffect(() => native ? watchSlow(report => void window.desktop.logs.slow(report).catch(() => {})) : undefined, [])
  const tr = useT()
  const memory = useRef<ReturnType<typeof connectProjectMemory> | null>(null)
  const [picking, setPicking] = useState(false)
  const [recording] = useState(() => native ? desktopRecording(() => engine) : null)
  useEffect(() => recording?.connect(), [recording])
  const root = useUi(s => s.root), { kind } = useProjectKind(root?.path)
  const preview = useUi(s => s.preview)
  const browsing = useUi(s => s.browser === 'visible')
  const set = useUi(s => s.set)
  const workspaceView = useAgent(s => s.view)
  const mode = useUi(s => s.mode)
  const selected = useUi(s => s.selected)
  const composing = useUi(s => !!s.seedDraft)
  const [seedPath, setSeedPath] = useState<string | null>(null)
  const canvasSelection = !preview && !browsing && mode === 'canvas' && workspaceView !== 'conversation' ? selected : null
  const showRecipe = !composing && canvasSelection?.seed && canvasSelection.path === seedPath
  const mediaSelected = ['image', 'video', 'audio'].includes(canvasSelection?.fileType ?? '')
  useEffect(() => { if (!showRecipe) setSeedPath(null) }, [showRecipe, seedPath])

  useEffect(() => desktop ? connectAgentStore(session => {
    const project = useUi.getState().root?.path
    if (project && sessionProject(session, [project]) === project) {
      engine?.markTaskChanges(project, session.changes)
      void engine?.refreshLoaded()
    }
  }) : undefined, [])

  useEffect(() => desktop ? connectCanvas() : undefined, [])

  const canvasCallbacks: import('./canvas/engine').Callbacks = {
      taskActive: (project, directory) => desktop && !useUi.getState().fileBusy &&
        useAgent.getState().sessions.some(s => agentBusy(s.status) && sessionProject(s, [project]) === project &&
          (directory === s.cwd || directory.startsWith(s.cwd.replace(/[/\\]$/, '') + (s.cwd.includes('\\') ? '\\' : '/')))),
      onCameraInput: () => memory.current?.cameraChanged(),
      onPath: (path: import('./canvas/engine').Node[]) => set({ crumbs: path.map(n => ({ id: n.id, name: n.name, path: n.entry?.path })) }),
      onNavigation: navigation => set({ navigation }),
      onLayoutCommit: clearFileRedo,
      onLayoutEdit: layoutEdit => set({ layoutEdit, ...(layoutEdit.busy && useUi.getState().toast?.undo ? { toast: null } : {}) }),
      onStats: stats => set({ stats }),
      onOpen: useUi.getState().open,
      onSeedOpen: entry => { void openNode(entry).then(open => { if (!open) setSeedPath(entry.path) }) },
      onTap: (entry, point) => { void tapNode(entry, point) },
      onAdd: (dir, point) => { void addAt(dir, point) },
      onAgentDrag: hoverConversation,
      onMultiSelect: multiSelection => set({ multiSelection }),
      onSelect: selected => set({ selected, inspectorOpen: !!selected && selected.path === useUi.getState().selected?.path && useUi.getState().inspectorOpen }),
      onEntryChange: (previous, current) => {
        const preview = useUi.getState().preview
        const updated = updatePreview(preview, previous, current)
        const tabs = useUi.getState().tabs
        const changed = tabs.flatMap(file => updatePreview({ files: [file], index: 0 }, previous, current)?.files ?? [])
        const next = [...new Map(changed.map(file => [file.path, file])).values()]
        if (updated !== preview || tabs.length !== next.length || tabs.some((t,i) => t !== next[i]))
          set({ preview: updated, tabs: next })
      },
      onMove: (file, dest, point, entries) => { void move(file, dest, point, entries) },
      onContextMenu: ctx => { void contextMenu(ctx) },
      onNotice: text => toast(text, { kind: 'bad' }),
      onFocus: entry => set({ codeFocus: entry }),
    }
  const onCanvasReady = useCallback((e: CanvasEngine) => {
    engine = e
    const disconnectHistory = desktop ? observeWork(e) : undefined
    const applyPreferences = ({ settings, dark, locale, palette }: ReturnType<typeof usePreferences.getState>) =>
      e.configureWorkbench(settings, dark, locale, palette.board)
    applyPreferences(usePreferences.getState())
    const unsubscribe = usePreferences.subscribe(applyPreferences)
    e.referenceRoot = assetRoot
    if (phone) e.edge = 20
    try {
      memory.current = connectProjectMemory(e, desktop ? localStorage : sessionStorage, path => host.resolve(path), () => !isMobile())
    } catch { /* Storage may be unavailable in a private browser context. */ }
    let alive = true
    const originalRoot = useUi.getState().root
    initialProject().then(r => { if (alive && r && useUi.getState().root === originalRoot) { set({ root: r }); e.setRoot(r) } }).catch(() => toast(tr('目录加载失败，请刷新重试'), {kind:"bad"}))
    const onFocus = () => { if (!useUi.getState().renaming) void e.refreshLoaded() }
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      unsubscribe()
      memory.current?.dispose()
      memory.current = null
      window.removeEventListener('focus', onFocus)
      disconnectHistory?.()
      engine = null
    }
  }, [set])

  // 预览或路径输入打开时画布不响应键盘
  const pathEditing = useUi(s => s.pathEditing)
  const renaming = useUi(s => s.renaming)
  const codeFocus = useUi(s => s.codeFocus)
  const fileBusy = useUi(s => s.fileBusy || !!s.fileTask && !taskFinished(s.fileTask))
  useEffect(() => { if (engine) engine.keyboardEnabled = !browsing && mode === 'canvas' && workspaceView !== 'conversation' && !preview && pathEditing === null && !renaming && !codeFocus && !fileBusy }, [preview, pathEditing, renaming, codeFocus, fileBusy, workspaceView, mode, browsing])
  useEffect(() => { if (engine) engine.updatesPaused = !!renaming || fileBusy }, [renaming, fileBusy])
  useEffect(() => { resetFileHistory() }, [root?.path])

  // ⌘Z 撤销；⇧⌘N 在当前位置新建文件夹
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]')) return
      const st = useUi.getState()
      const directory = st.mode !== 'canvas'
      if (directory && !(e.target as HTMLElement)?.closest?.('.directory-browser')) return
      if (useAgent.getState().view === 'conversation' || st.browser === 'visible' || st.preview || st.renaming || st.codeFocus || st.fileBusy || (st.fileTask && !taskFinished(st.fileTask)) || st.pathEditing !== null || !st.root || engine?.layoutEditor.interacting) return
      const k = e.key.toLowerCase()
      const mod = e.metaKey || e.ctrlKey
      const shown = (e.target as HTMLElement)?.closest?.('.directory')?.getAttribute('data-selection')
      const selected = !directory || shown === st.selected?.path ? st.selected : null
      const dir = !directory && selected?.kind === 'dir' ? selected : engine?.currentDir()
      const editable = selected && selected.path !== st.root.path
      if ((native || !desktop) && (host.platform === 'darwin' ? e.metaKey && k === 'backspace' : k === 'delete') && editable) { e.preventDefault(); void trash(selected); return }
      if (k === 'f2' && editable) { e.preventDefault(); st.set({ renaming: { path: selected.path, name: selected.name, kind: selected.kind, created: false } }); return }
      if (!mod) return
      if (k === 'g' && e.shiftKey && editable && selected.kind === 'dir') { e.preventDefault(); void dissolve(selected) }
      else if ((k === 'z' && e.shiftKey) || (k === 'y' && host.platform !== 'darwin')) { e.preventDefault(); void redoLatest() }
      else if (k === 'z' && !e.shiftKey) { e.preventDefault(); void undoLatest() }
      else if (k === 'n') { e.preventDefault(); if (e.shiftKey) void newFolderHere(); else if (dir) void newFile(dir) }
      // Text selected anywhere, such as in the conversation, is what ⌘C copies. The canvas selection stays for later.
      else if ((k === 'c' || k === 'x') && window.getSelection()?.toString().trim()) return
      else if (k === 'c' && selected && (e.altKey || (host.platform !== 'darwin' && e.shiftKey))) { e.preventDefault(); void host.copyText(selected.path).then(() => toast(tr('已复制路径'))) }
      else if ((k === 'c' || k === 'x') && editable) { e.preventDefault(); void copyFiles(selected, k === 'x' ? 'cut' : 'copy') }
      else if (k === 'v' && dir) { e.preventDefault(); void pasteFiles(dir) }
      else if (k === 'r') {
        e.preventDefault()
        void engine?.refreshLoaded()
        if (directory) st.set({ refresh: st.refresh + 1 })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openRoot = (r: Entry) => {
    const agent = useAgent.getState()
    if (!agent.activeId) agent.setDirectory(null)
    if (agent.view === 'conversation' && !phone) agent.setView('split')
    set({ root: r, preview: null, mode: 'canvas', pathEditing: null, codeFocus: null, selected: null, multiSelection: [] })
    engine?.setRoot(r)
  }
  // The computer and its phones show the same project, whoever opened it.
  useEffect(() => desktop ? window.desktop.onProject(entry => {
    if (useUi.getState().root?.path === entry.path) return
    openRoot(entry)
    toast((phone ? tr('电脑打开了') : tr('手机打开了')) + '「' + entry.name + '」')
  }) : undefined, [])
  useEffect(() => desktop ? window.desktop.onProjectSettle(readyToFollow) : undefined, [])
  const pick = async () => {
    if (fileBusy || renaming) return toast(tr('请先完成当前编辑或文件操作'))
    if (!(await settleComposer())) return
    if (!desktop) return setPicking(true)
    if (!native) {
      // The path field also opens folders outside the current project.
      if (workspaceView === 'conversation') useAgent.getState().setView('split')
      return set({ preview: null, pathEditing: root ? root.path : null, pathMode: 'root' })
    }
    try {
      const r = await host.pickRoot()
      if (r) {
        openRoot(r)
      }
    } catch { toast(tr('无法打开项目目录'), { kind: 'bad' }) }
  }

  return (
    <Workbench onPick={pick} onRoot={openRoot} recording={recording ?? undefined} conversationTools={recording && <RecordingControls controller={recording} compact={workspaceView === 'workspace'} inMenu={workspaceView !== 'workspace'} />}>
      {picking && <ProjectPicker close={() => setPicking(false)} choose={openRoot} />}
      <FileCanvas id="stage" source={source} callbacks={canvasCallbacks} onReady={onCanvasReady} />
      {desktop && root && !kind && <AgentCursors key={root.path} root={root.path} />}
      {canvasSelection && !composing && (mediaSelected || canvasSelection.seed || native && isPage(canvasSelection) && canPublish(canvasSelection)) &&
        <CanvasNodeTools openRecipe={() => setSeedPath(canvasSelection.path)} compact={!showRecipe && !!canvasSelection.seed} key={canvasSelection.path} entry={canvasSelection} close={() => setSeedPath(null)} />}
      {root ? (
        <div className={codeFocus ? 'hud-hidden' : ''}>
          <StatusPanel />
        </div>
      ) : !desktop ? <div className="wb-placeholder">{tr('正在读取云端目录…')}</div> : (
        <div className="empty">
          <div className="empty-map"><Icon name="map" size={46} /></div>
          <span className="empty-eyebrow">{tr('新建项目')}</span>
          <h1>{tr('选择文件夹，打开无限画布')}</h1>
          <p>{tr('放大探索里面的文件，缩小看回整个世界。')}<br />{tr('照片、视频和文档，都在它们原来的位置。')}</p>
          <PathBar initial="~/" mode="root" inline onClose={() => {}} onRoot={openRoot} />
          {native && <>
            <div className="or">{tr('或')}</div>
            <button type="button" className="primary" onClick={pick}>{tr('选择项目文件夹…')}</button>
          </>}
        </div>
      )}
      <CodeView />
      <RenameBox />
      {native && <UpdateNotice />}
      {native && <UsageNotice />}
    </Workbench>
  )
}
