import { useEffect, useRef } from 'react'
import type { Entry } from '@core/types'
import { CanvasEngine } from './canvas/engine'
import { IpcSource } from './sources/ipcSource'
import { useUi } from './ui/store'
import { TopBar } from './ui/TopBar'
import { Icon } from './ui/Icon'
import { StatusPanel } from './ui/StatusPanel'
import { Preview } from './ui/Preview'
import { PathBar } from './ui/PathBar'
import { Toast } from './ui/Toast'
import { RenameBox } from './ui/RenameBox'
import { CodeView } from './ui/CodeView'
import { move, undo, newFolderHere, contextMenu, toast } from './ui/ops'
import { updatePreview } from './ui/previewChanges'

export const source = new IpcSource()
export let engine: CanvasEngine | null = null

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const root = useUi(s => s.root)
  const preview = useUi(s => s.preview)
  const set = useUi(s => s.set)

  useEffect(() => {
    const e = new CanvasEngine(canvasRef.current!, source, {
      onPath: path => set({ crumbs: path.map(n => ({ id: n.id, name: n.name, path: n.entry?.path })) }),
      onNavigation: navigation => set({ navigation }),
      onLayoutEdit: layoutEdit => set({ layoutEdit }),
      onStats: stats => set({ stats }),
      onOpen: (files, index) => set({ preview: { files, index } }),
      onSelect: selected => set({ selected }),
      onEntryChange: (previous, current) => {
        const preview = useUi.getState().preview
        const updated = updatePreview(preview, previous, current)
        if (updated !== preview) set({ preview: updated })
      },
      onMove: (file, dest) => { void move(file, dest) },
      onContextMenu: ctx => { void contextMenu(ctx) },
      onNotice: text => toast(text, { kind: 'bad' }),
      onFocus: entry => set({ codeFocus: entry }),
    })
    try { e.wheelMode = (localStorage.getItem('wheelMode') as typeof e.wheelMode) || 'auto' } catch { /* 无存储 */ }
    engine = e
    let alive = true
    source.root().then(r => { if (alive && r) { set({ root: r }); e.setRoot(r) } })
    const onFocus = () => { if (!useUi.getState().renaming) void e.refreshLoaded() }
    window.addEventListener('focus', onFocus)
    return () => { alive = false; window.removeEventListener('focus', onFocus); e.dispose(); engine = null }
  }, [set])

  // 预览或路径输入打开时画布不响应键盘
  const pathEditing = useUi(s => s.pathEditing)
  const renaming = useUi(s => s.renaming)
  const codeFocus = useUi(s => s.codeFocus)
  useEffect(() => { if (engine) engine.keyboardEnabled = !preview && pathEditing === null && !renaming && !codeFocus }, [preview, pathEditing, renaming, codeFocus])
  useEffect(() => { if (engine) engine.updatesPaused = !!renaming }, [renaming])

  // ⌘Z 撤销；⇧⌘N 在当前位置新建文件夹
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      if ((e.target as HTMLElement)?.closest?.('input,textarea,[contenteditable="true"]')) return
      const st = useUi.getState()
      if (st.preview || st.renaming || st.codeFocus || st.pathEditing !== null || !st.root) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); if (st.layoutEdit.active) void engine?.layoutEditor.undo(); else void undo() }
      else if (k === 'n' && e.shiftKey) { e.preventDefault(); void newFolderHere() }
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
    <>
      <canvas id="stage" ref={canvasRef} />
      <TopBar onPick={pick} onRoot={openRoot} />
      {root ? (
        <div className={codeFocus ? 'hud-hidden' : ''}>
          <StatusPanel />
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
      <Toast onUndo={() => void undo()} />
      {preview && (
        <Preview
          files={preview.files}
          index={preview.index}
          source={source}
          onIndex={i => { set({ preview: { ...preview, index: i } }); engine?.selectEntry(preview.files[i]) }}
          onClose={() => set({ preview: null })}
        />
      )}
    </>
  )
}
