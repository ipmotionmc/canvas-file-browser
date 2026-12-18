import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileCanvas } from '../../../src/renderer/src/components/FileCanvas'
import { ReplaySource } from '../../../src/renderer/src/sources/replaySource'
import type { CanvasEngine, FileAccent } from '../../../src/renderer/src/canvas/engine'
import { CameraBinding } from './cameraBinding'
import { canApproach, composeFrame, type FramingCue } from './cameraDirection'
import { Maximize, Plus, Minus } from 'lucide-react'
import { ResourceUrls } from '../resources'
import { originalMediaUrl } from '../config'
import type { ReplayState, ReplayCamera, Rect } from '../../../src/core/operations'

export interface CanvasSurface {
  /** Client coordinates of a resident node. Never loads or focuses a directory. */
  bounds(nodeId: string): Rect | null
  onLayout(listener: () => void): () => void
}

type Props = {
  ref?: React.Ref<CanvasSurface>
  state: ReplayState
  urls: ResourceUrls
  camera: ReplayCamera
  cue?: FramingCue
  videoPoster?: (versionId: string) => Promise<Blob | null>
  onCamera: (camera: ReplayCamera) => void
  onOpen: (nodeId: string) => void
  animate: boolean
  accents?: ReadonlyMap<string, FileAccent>
  frame: Pick<Rect, 'width' | 'height'>
}

/** Website adapter only: all nodes, previews, input and zoom use the desktop engine. */
export function Canvas(props: Props) {
  const { state, urls, camera: recorded, frame, onOpen, cue } = props
  const source = useMemo(
    () => new ReplaySource(state, urls.resources, (id) => urls.get(id), props.videoPoster, originalMediaUrl),
    [urls, props.videoPoster]
  )
  const engine = useRef<CanvasEngine | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const layoutListeners = useRef(new Set<() => void>())
  useImperativeHandle(
    props.ref,
    () => ({
      onLayout(listener) {
        const listeners = layoutListeners.current
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      bounds(id) {
        const r = engine.current?.rectOf(id)
        const view = surface.current?.getBoundingClientRect()
        if (!r || !view?.width || !view.height) return null
        const cx = r.x + r.w / 2,
          cy = r.y + r.h / 2
        if (cx < 0 || cy < 0 || cx > view.width || cy > view.height) return null
        return { x: view.left + r.x, y: view.top + r.y, width: r.w, height: r.h }
      },
    }),
    []
  )
  const current = useRef(props)
  current.current = props
  const binding = useRef<CameraBinding | null>(null)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])
  const [zoomLabel, setZoomLabel] = useState('100%')
  const [plan, setPlan] = useState<ReturnType<typeof composeFrame>>()
  const measured = useRef<FramingCue>(undefined)
  const [reduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)'))
  const currentPlan = cue && plan?.shot === cue.shot && plan.seekId === cue.seekId ? plan : undefined
  const pose = cue && currentPlan?.at(cue.time)
  const camera = pose?.camera ?? recorded
  useLayoutEffect(() => {
    engine.current?.setFileAccents(
      props.accents,
      pose?.strength && cue ? { path: cue.nodeId, strength: pose.strength } : undefined
    )
  }, [props.accents, pose?.strength, cue?.nodeId])
  useLayoutEffect(() => {
    source.update(state)
  }, [source, state])
  useLayoutEffect(() => {
    binding.current?.receive(camera, frame, props.animate)
  }, [camera.x, camera.y, camera.zoom, frame.width, frame.height, props.animate, source])
  useLayoutEffect(() => {
    if (
      !cue ||
      !props.animate ||
      currentPlan ||
      !canApproach(cue) ||
      !engine.current ||
      !surface.current ||
      reduced.matches
    )
      return
    if (measured.current?.shot === cue.shot && measured.current.seekId === cue.seekId) return
    const r = engine.current.rectOf(cue.nodeId)
    if (!r) return
    // A resident node only needs one measurement, even if already large.
    measured.current = cue
    const next = composeFrame(cue, recorded, frame, surface.current.getBoundingClientRect(), {
      x: r.x,
      y: r.y,
      width: r.w,
      height: r.h,
    })
    if (next) setPlan(next)
  }, [cue, currentPlan, recorded, frame, props.animate, reduced])
  // A seek can restore selection before the target directory has loaded.
  // Retry only on existing engine frames. Never poll or force a directory read.
  const pendingSelection = useRef<string | null>(null)
  function restoreSelection() {
    const id = pendingSelection.current
    if (id && engine.current?.selectLoadedPath(id)) pendingSelection.current = null
  }
  useLayoutEffect(() => {
    pendingSelection.current = state.selectedId
    if (!state.selectedId) engine.current?.clearSelection()
    else restoreSelection()
  }, [source, state.selectedId, props.animate])
  return (
    <div
      ref={surface}
      onPointerDown={() => {
        pendingSelection.current = null
      }}
      className="canvas-surface shared-file-canvas"
      data-framing={pose && props.animate ? 'approach' : undefined}
      aria-label="可探索的文件目录画布"
    >
      <FileCanvas
        source={source}
        onReady={(e) => {
          engine.current = e
          e.keyboardEnabled = false
          e.wheelMode = 'auto'
          binding.current = new CameraBinding(e, current.current.frame, (view) =>
            current.current.onCamera(view)
          )
          binding.current.receive(current.current.camera, current.current.frame, current.current.animate)
          void source.root().then((root) => {
            if (engine.current === e && root) e.setRoot(root)
          })
          return () => {
            engine.current = null
            binding.current = null
          }
        }}
        callbacks={{
          onPath: () => {},
          onSelect: () => {},
          onMove: () => {},
          onContextMenu: () => {},
          onNotice: setNotice,
          onOpen: (files, index) => onOpen(files[index].id),
          onFocus: (entry) => {
            if (entry) onOpen(entry.id)
          },
          onCameraInput: () => binding.current?.input(),
          onStats: (stats) => {
            restoreSelection()
            layoutListeners.current.forEach((listener) => listener())
            setZoomLabel(
              stats.zoom.startsWith('10^')
                ? stats.zoom
                : Math.round(Number.parseFloat(stats.zoom) * 100) + '%'
            )
          },
        }}
      />
      <div className="canvas-tools">
        <button aria-label="缩小画布" onClick={() => engine.current?.zoomBy(1 / 1.3)}>
          <Minus size={14} />
        </button>
        <span>{zoomLabel}</span>
        <button aria-label="放大画布" onClick={() => engine.current?.zoomBy(1.3)}>
          <Plus size={14} />
        </button>
        <i />
        <button aria-label="查看全局画布" onClick={() => engine.current?.overview()}>
          <Maximize size={15} />
        </button>
      </div>
      {notice && <div className="canvas-hint">{notice}</div>}
    </div>
  )
}
