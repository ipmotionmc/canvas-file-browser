import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileCanvas } from '../../../src/renderer/src/components/FileCanvas'
import { ReplaySource } from '../../../src/renderer/src/sources/replaySource'
import type { CanvasEngine } from '../../../src/renderer/src/canvas/engine'
import { CameraBinding } from './cameraBinding'
import { Icon } from '../icons'
import { ResourceUrls } from '../resources'
import type { ReplayState, ReplayCamera, Rect } from '../../../src/core/operations'

type Props = { state: ReplayState; urls: ResourceUrls; camera: ReplayCamera; onCamera: (camera: ReplayCamera) => void; onOpen: (nodeId: string) => void; animate: boolean; frame: Pick<Rect, 'width' | 'height'> }

/** Website adapter only: all nodes, previews, input and zoom use the desktop engine. */
export function Canvas(props: Props) {
  const { state, urls, camera, frame, onOpen } = props
  const source = useMemo(() => new ReplaySource(state, urls.resources, id => urls.get(id)), [urls])
  const engine = useRef<CanvasEngine | null>(null)
  const current = useRef(props); current.current = props
  const binding = useRef<CameraBinding | null>(null)
  const [notice, setNotice] = useState('')
  const [zoomLabel, setZoomLabel] = useState('100%')
  useLayoutEffect(() => { source.update(state) }, [source, state])
  useLayoutEffect(() => { binding.current?.receive(camera, frame, props.animate) }, [camera.x, camera.y, camera.zoom, frame.width, frame.height, props.animate, source])
  useLayoutEffect(() => {
    const entry = state.selectedId && state.nodes[state.selectedId]
    if (entry && !entry.deleted) void source.list(entry.parentId ?? state.rootId).then(entries => {
      const selected = entries.find(e => e.id === entry.id)
      if (selected) engine.current?.selectEntry(selected)
    })
  }, [source, state.selectedId])
  return <div className="canvas-surface shared-file-canvas" aria-label="可探索的文件目录画布">
    <FileCanvas source={source} onReady={e => {
      engine.current = e; e.wheelMode = 'auto'
      e.viewInsets = { horizontal: 48, vertical: 72 }
      binding.current = new CameraBinding(e, current.current.frame, view => current.current.onCamera(view))
      binding.current.receive(current.current.camera, current.current.frame, current.current.animate)
      void source.root().then(root => { if (engine.current === e && root) e.setRoot(root) })
      return () => { engine.current = null; binding.current = null }
    }} callbacks={{
      onPath: () => {}, onSelect: () => {}, onMove: () => {}, onContextMenu: () => {},
      onNotice: setNotice,
      onOpen: (files, index) => onOpen(files[index].id), onFocus: entry => { if (entry) onOpen(entry.id) },
      onCameraInput: () => binding.current?.input(),
      onStats: stats => setZoomLabel(stats.zoom.startsWith('10^') ? stats.zoom : Math.round(Number.parseFloat(stats.zoom) * 100) + '%'),
    }} />
    <div className="canvas-tools">
      <button aria-label="缩小画布" onClick={() => engine.current?.zoomBy(1 / 1.2)}><Icon name="minus" size={14} /></button>
      <span>{zoomLabel}</span>
      <button aria-label="放大画布" onClick={() => engine.current?.zoomBy(1.2)}><Icon name="plus" size={14} /></button><i />
      <button aria-label="查看全局画布" onClick={() => engine.current?.overview()}><Icon name="map" size={15} /></button>
    </div>
    <div className="canvas-hint">{notice || '与客户端共用画布 · 拖动平移 · 滚轮缩放 · 双击查看文件'}</div>
  </div>
}
