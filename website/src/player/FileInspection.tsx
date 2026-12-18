import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileViewer } from './FileViewer'
import { formatTime, viewerFile } from './format'
import type { Controller, Inspection } from './useReplayController'

export function FileInspection({
  c,
  inspection,
  cover,
}: {
  c: Controller
  inspection: Inspection
  cover?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [viewer, setViewer] = useState(inspection.viewer)
  const { state, nodeIds, label } = inspection
  const index = nodeIds?.indexOf(viewer.nodeId) ?? -1
  const version = state.versions[viewer.versionId]
  const snapshot = useMemo(() => c.timeline.atSequence(version.sequence), [c.timeline, version.sequence])
  const start =
    inspection.frameMs !== undefined && viewer.versionId === inspection.viewer.versionId
      ? inspection.frameMs / 1000
      : c.preview?.versionId === viewer.versionId
        ? (c.preview.offset + c.time - c.preview.start) / 1000
        : undefined
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const open = (id: string) => setViewer(viewerFile(state, id))
  return (
    <dialog
      ref={dialog}
      aria-label="查看项目文件"
      className="replay-inspection"
      onCancel={c.closeFiles}
      onClick={(e) => {
        if (e.target === e.currentTarget) c.closeFiles()
      }}
      onKeyDown={(e) => {
        if (
          index < 0 ||
          e.defaultPrevented ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.currentTarget.querySelector('.attachment-lightbox') ||
          (e.target as HTMLElement).closest('video,audio,input,textarea,.cm-editor,[role=combobox]')
        )
          return
        const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        const next = step && nodeIds?.[index + step]
        if (next) {
          e.preventDefault()
          open(next)
        }
      }}
    >
      <nav>
        <button onClick={c.closeFiles}>
          <ArrowLeft size={15} />
          回到回放 <time>{formatTime(c.time)}</time>
        </button>
        {label && <span>{label}</span>}
        {nodeIds && nodeIds.length > 1 && index >= 0 && (
          <div>
            <button aria-label="上一个文件" disabled={!index} onClick={() => open(nodeIds[index - 1])}>
              <ChevronLeft size={16} />
            </button>
            <span>
              {index + 1} / {nodeIds.length}
            </span>
            <button
              aria-label="下一个文件"
              disabled={index === nodeIds.length - 1}
              onClick={() => open(nodeIds[index + 1])}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </nav>
      <FileViewer
        key={viewer.nodeId}
        viewer={viewer}
        embeddedDialog
        state={state}
        snapshot={snapshot}
        urls={c.urls}
        featuredId={c.bundle.presentation.featuredNodeIds?.[0]}
        playing={false}
        initialTime={start}
        poster={c.finale?.versionId === viewer.versionId && start === undefined ? cover : undefined}
        onPick={open}
        onClose={c.closeFiles}
        onVersion={(versionId) => setViewer({ ...viewer, versionId })}
      />
    </dialog>
  )
}
