import { useT } from '../preferences/i18n'
import { useState, type DragEvent, type ReactNode } from 'react'
import { AudioLines, Film, FolderOpen, ImagePlus, Table2, Upload } from 'lucide-react'
import { engine } from '../App'
import { desktop, native, host } from '../sources/runtime'
import { useUi } from '../ui/store'
import { addNode } from './mediaNode'
import { importFiles, newFile, toast } from '../ui/ops'

function ProjectStart() {
  const tr = useT()
  const root = useUi((s) => s.root)
  const empty = useUi((s) => s.stats?.emptyProject)
  const busy = useUi((s) => s.fileBusy || !!s.renaming)
  const draft = useUi((s) => !!s.seedDraft)
  if (!root || !empty || draft) return null
  return (
    <div className="project-start" role="group" aria-label={tr('开始创作')}>
      <h2>{tr('从这里开始创作')}</h2>
      <p>{tr('双击画布，随时添加图片、视频或音频')}</p>
      <p>{desktop ? tr('把素材放入项目文件夹，画布会自动更新') : tr('将素材拖到画布，或从电脑上传')}</p>
      <div>
        <button disabled={busy} onClick={() => void addNode('image', root.path)}>
          <ImagePlus />
          {tr('图片')}</button>
        <button disabled={busy} onClick={() => void addNode('video', root.path)}>
          <Film />
          {tr('视频')}</button>
        <button disabled={busy} onClick={() => void addNode('audio', root.path)}>
          <AudioLines />
          {tr('音频')}</button>
        <button disabled={busy} onClick={() => void newFile(root, 'csv')}>
          <Table2 />
          {tr('新建表格')}</button>
        {native ? (
          <button
            disabled={busy}
            onClick={async () => {
              const error = await host.open(root.path)
              if (error) toast(error, { kind: 'bad' })
            }}
          >
            <FolderOpen />
            {tr('打开目录')}</button>
        ) : !desktop && (
          <button disabled={busy} onClick={() => document.getElementById('workspace-upload')?.click()}>
            <Upload />
            {tr('上传素材')}</button>
        )}
      </div>
    </div>
  )
}

export function CanvasSurface({ children, visible }: { children: ReactNode; visible: boolean }) {
  const tr = useT()
  const [over, target] = useState('')
  const fileDrag = (e: DragEvent) => !desktop && visible && e.dataTransfer.types.includes('Files')
  const directory = (e: DragEvent) => {
    const state = useUi.getState()
    if (!engine || state.fileBusy || state.renaming || state.pathEditing !== null || engine.layoutEditor.interacting)
      return null
    return engine.dropDirectory(e.clientX, e.clientY)
  }
  return (
    <div
      className="canvas-surface"
      style={{ visibility: visible ? 'visible' : 'hidden' }}
      onDragOver={(e) => {
        if (!fileDrag(e)) return
        e.preventDefault()
        const dir = directory(e)
        e.dataTransfer.dropEffect = dir ? 'copy' : 'none'
        target(dir?.name ?? '')
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) target('')
      }}
      onDrop={(e) => {
        target('')
        if (!fileDrag(e)) return
        e.preventDefault()
        const dir = directory(e)
        if (!dir) return
        if (Array.from(e.dataTransfer.items).some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
          toast(tr('暂不支持上传文件夹，请选择其中的文件'), { kind: 'bad' })
          return
        }
        void importFiles(dir, Array.from(e.dataTransfer.files))
      }}
    >
      {children}
      {visible && !over && <ProjectStart />}
      {over && (
        <div className="project-drop">
          <span>
            <Upload />
            上传到「{over}」
          </span>
        </div>
      )}
    </div>
  )
}
