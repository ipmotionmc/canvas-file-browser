import { useEffect, useRef } from 'react'
import type { Entry } from '@core/types'
import { CanvasEngine } from './canvas/engine'
import { IpcSource } from './sources/ipcSource'
import { useUi } from './ui/store'
import { TopBar } from './ui/TopBar'
import { StatusPanel } from './ui/StatusPanel'
import { Preview } from './ui/Preview'
import { PathBar } from './ui/PathBar'
import { Toast } from './ui/Toast'
import { RenameBox } from './ui/RenameBox'
import { CodeView } from './ui/CodeView'
import { move, undo, newFolder, contextMenu, toast } from './ui/ops'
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
      if ((e.target as HTMLElement)?.closest?.('input,textarea')) return
      const st = useUi.getState()
      if (st.preview || st.renaming || !st.root) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); void undo() }
      else if (k === 'n' && e.shiftKey) { e.preventDefault(); const d = engine?.currentDir(); if (d) void newFolder(d) }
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
          <div id="hint" className="hud">
            双指平移 · 捏合缩放 · 按住空白处拖动平移 · 双击文件夹飞入 · 双击文件或 <kbd>空格</kbd> 预览 · <kbd>⌘L</kbd> 输入路径<br />
            拖动移动 · 右键新建、重命名 · <kbd>⌘Z</kbd> 撤销 · 代码文件：放大看结构，点函数名或双击进入阅读
          </div>
        </div>
      ) : (
        <div className="empty">
          <h1>素材画布</h1>
          <p>选择一个文件夹，把它铺成一张可以无限缩放的画布。</p>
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
