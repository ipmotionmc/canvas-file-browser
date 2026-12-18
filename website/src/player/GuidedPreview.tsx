import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowRight, Eye, EyeOff, Pause, Play, X, ZoomIn } from 'lucide-react'
import type { FileVersion, Rect } from '@core/operations'
import type { Controller } from './useReplayController'
import type { CanvasSurface } from './Canvas'
import type { Still } from './direction'
import { basename } from './format'
import { PreviewMedia } from './FileViewer'
import { PlaybackImage, usePlaybackMedia } from '../PlaybackMedia'
import { guideMotion } from './guideMotion'
import { shotOrigin, type ShotWindow } from './shotMotion'
import '../styles/guided-preview.css'

// Read only from this playhead's versions. The edit cannot supply a URL.
function StillFrame({ c, frame, reveal }: { c: Controller; frame: Still; reveal: number }) {
  const [ratio, setRatio] = useState(16 / 9)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const version = c.state.versions[frame.versionId]
  const resource = version && c.bundle.resources[version.resourceId]
  const available =
    version &&
    !version.unavailable &&
    !c.state.nodes[version.nodeId]?.deleted &&
    resource?.mime.startsWith('video/') &&
    !failed
  const source = usePlaybackMedia(available ? c.urls.get(resource.id) : '', () => setFailed(true))
  const { ms, circle } = frame
  const atFrame = (video: HTMLVideoElement) => {
    if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime * 1000 - ms) < 25)
      setReady(true)
  }
  return (
    <figure>
      <div className="guide-still">
        {available && (
          <button
            type="button"
            disabled={!ready}
            aria-label={'查看原片 · ' + frame.label}
            title="在原片中查看这一帧"
            onClick={() =>
              c.browseFile({
                state: c.state,
                viewer: { nodeId: version.nodeId, versionId: version.id },
                frameMs: ms,
                label: frame.label,
              })
            }
            style={{ aspectRatio: ratio, width: 'min(100%, ' + ratio * 100 + 'cqh)' }}
          >
            <video
              muted
              playsInline
              preload="auto"
              {...source}
              onLoadedMetadata={({ currentTarget: v }) => {
                if (ms >= v.duration * 1000 || !v.videoHeight) return source.onError()
                setRatio(v.videoWidth / v.videoHeight)
                v.currentTime = ms / 1000
              }}
              onLoadedData={(e) => {
                source.onLoadedData()
                atFrame(e.currentTarget)
              }}
              onSeeked={(e) => {
                source.onSeeked()
                atFrame(e.currentTarget)
              }}
              style={{ visibility: ready ? 'visible' : 'hidden' }}
            />
            {ready && circle && (
              <i
                aria-hidden
                style={{
                  left: circle.x * 100 + '%',
                  top: circle.y * 100 + '%',
                  width: circle.radius * 200 + '%',
                  opacity: Math.min(reveal * 4, 1),
                }}
              >
                <svg viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r="48"
                    pathLength="1"
                    strokeDasharray="1"
                    strokeDashoffset={1 - reveal}
                  />
                </svg>
              </i>
            )}
            {ready && <ZoomIn aria-hidden className="guide-zoom" size={28} />}
          </button>
        )}
        {failed ? (
          <button className="guide-retry" type="button" onClick={() => setFailed(false)}>
            画面加载失败，点击重试
          </button>
        ) : (
          (!available || !ready) && (
            <span role="status">{available ? '正在定位画面…' : '无法读取这一帧'}</span>
          )
        )}
      </div>
      <figcaption>
        <strong>{frame.label}</strong>
        {available && (
          <small>
            {basename(version.path)} · {(ms / 1000).toFixed(3)} s
          </small>
        )}
      </figcaption>
    </figure>
  )
}

// The guide owns no playback loop or camera. Pausing or seeking the parent
// controls the quote, file outline, transition, video and frame annotations.
export function GuidedPreview({
  c,
  surface,
  shot,
  version,
  quote,
  children,
}: {
  c: Controller
  surface: RefObject<CanvasSurface | null>
  shot: ShotWindow
  version: FileVersion
  quote: { text: string; role: 'assistant' | 'user' }
  children: ReactNode
}) {
  const root = useRef<HTMLElement>(null)
  const art = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLElement>(null)
  const [box, setBox] = useState<{ node: Rect; target: Rect; startY: number; endY: number }>()
  const [failed, setFailed] = useState(false)
  const [below, setBelow] = useState(false)
  const [annotated, setAnnotated] = useState(true)
  const [reduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const elapsed = c.time - shot.start
  const length = shot.end - shot.start
  const motion = guideMotion(shot, c.time, c.typingFrom.time, reduced)
  const open = motion.art
  const frames = shot.guidance?.frames
  const { nodeId } = version
  const pending = c.previewPending
  useLayoutEffect(() => {
    if (shot.document) return
    const media = Array.from(art.current!.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video'))
    pending.current = (time) =>
      time >= shot.start + motion.expandAt &&
      media.some(
        (item) =>
          item.isConnected &&
          (item instanceof HTMLImageElement
            ? !item.complete
            : !item.error &&
              !item.ended &&
              (item.seeking || item.readyState < 2 || (!item.paused && item.readyState < 3)))
      )
    return () => {
      pending.current = null
    }
  }, [pending, shot, motion.expandAt, failed])

  useLayoutEffect(() => {
    const stage = root.current!,
      panel = art.current!,
      label = header.current!
    let previous: Rect | null = null
    const measure = (resized = false) => {
      const node = surface.current?.bounds(nodeId)
      if (!node) {
        previous = null
        setBelow(false)
        return setBox(undefined)
      }
      if (
        !resized &&
        previous &&
        node.x === previous.x &&
        node.y === previous.y &&
        node.width === previous.width &&
        node.height === previous.height
      )
        return
      previous = node
      const rect = stage.getBoundingClientRect()
      const x = node.x - rect.left,
        y = node.y - rect.top
      const target = {
        x: panel.offsetLeft,
        y: panel.offsetTop,
        width: panel.offsetWidth,
        height: panel.offsetHeight,
      }
      // Keep the quote on the same side for the whole shot. Re-measure
      // the untransformed panel after the flex direction changes.
      const lower = y + node.height / 2 < rect.height * 0.42
      setBelow(lower)
      setBox({
        node: { ...node, x, y },
        target,
        startY: lower ? label.offsetTop : label.offsetTop + label.offsetHeight,
        endY: lower ? y + node.height + 5 : y - 5,
      })
    }
    const observer = new ResizeObserver(() => measure(true))
    observer.observe(stage)
    observer.observe(panel)
    measure()
    // Lazy directories may arrive well after a seek. Listen to frames the
    // canvas already draws without scheduling new frames or reading folders.
    const unsubscribe = surface.current?.onLayout(measure)
    return () => {
      observer.disconnect()
      unsubscribe?.()
    }
  }, [surface, nodeId, c.seekId, below])
  const origin =
    box && !reduced && c.speed <= 2 && length / c.speed >= 1200 && shotOrigin(box.node, box.target)
  const distance = 1 - open
  const pose = origin
    ? 'translate(' +
      origin.x * distance +
      'px,' +
      origin.y * distance +
      'px) scale(' +
      (1 - (1 - origin.scale) * distance) +
      ')'
    : undefined
  const resource = c.bundle.resources[version.resourceId]
  const video = resource.mime.startsWith('video/')
  const revealed = elapsed >= motion.mediaStart
  const marker = box?.node
  const centerX = marker && marker.x + marker.width / 2
  const lineX =
    box && centerX !== undefined ? box.target.x + box.target.width * 0.25 + (centerX - box.target.x) * 0.5 : 0
  return (
    <section
      ref={root}
      className="guided-preview"
      data-below={below}
      aria-label={'对话特写 · ' + basename(version.path)}
    >
      <div className="guide-tint" style={{ opacity: 0.4 * motion.opacity + 0.595 * open }} />
      {marker && box && centerX !== undefined && elapsed < motion.mediaStart * 1.2 && (
        <div className="guide-anchor" style={{ opacity: 1 - open }} aria-hidden>
          {Math.abs(box.startY - box.endY) > 8 && (
            <svg width="100%" height="100%">
              <path
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - motion.trace}
                d={`M ${lineX} ${box.startY} C ${lineX} ${(box.startY + box.endY) / 2}, ${centerX} ${(box.startY + box.endY) / 2}, ${centerX} ${box.endY}`}
              />
              <circle cx={centerX} cy={box.endY} r="4" opacity={motion.anchor} />
            </svg>
          )}
          <i
            style={{
              opacity: motion.anchor,
              left: marker.x - 5,
              top: marker.y - 5,
              width: marker.width + 10,
              height: marker.height + 10,
            }}
          />
        </div>
      )}
      <header
        ref={header}
        style={{
          opacity: motion.opacity,
          transform: reduced
            ? undefined
            : 'translateY(' + (below ? 1 : -1) * (1 - motion.opacity) * 8 + 'px)',
        }}
      >
        <div>
          <b>{quote.role === 'user' ? '创作者原话' : 'Agent 回复'}</b>
          <ArrowRight size={14} />
          <span title={version.path}>{basename(version.path)}</span>
          {frames?.some((frame) => frame.circle) && (
            <button
              type="button"
              title={annotated ? '隐藏标注' : '显示标注'}
              aria-label={annotated ? '隐藏标注' : '显示标注'}
              onClick={() => setAnnotated(!annotated)}
            >
              {annotated ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
          )}
          <button type="button" aria-label={c.playing ? '暂停特写' : '继续特写'} onClick={c.play}>
            {c.playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button
            type="button"
            aria-label="跳过特写"
            title="跳过特写"
            onClick={() => c.seek(shot.end, c.playing)}
          >
            <X size={17} />
          </button>
        </div>
        <blockquote>{quote.text}</blockquote>
      </header>
      <div
        ref={art}
        className="guide-art"
        data-compare={frames?.length === 2}
        inert={!revealed}
        style={{ opacity: open, transform: pose }}
      >
        {frames ? (
          frames.map((frame, i) => (
            <StillFrame key={i} c={c} frame={frame} reveal={annotated ? motion.annotation(i) : 0} />
          ))
        ) : shot.document ? (
          children
        ) : failed ? (
          <button className="guide-retry" type="button" onClick={() => setFailed(false)}>
            素材加载失败，点击重试
          </button>
        ) : (
          <button type="button" aria-label={c.playing ? '暂停素材' : '继续播放素材'} onClick={c.play}>
            {video ? (
              <PreviewMedia
                src={c.urls.get(resource.id)}
                video
                presentation
                playing={revealed && c.playing}
                clock={{ time: (shot.offset + motion.mediaTime) / 1000, speed: c.speed, seekId: c.seekId }}
                onPlaybackError={() => setFailed(true)}
              />
            ) : (
              <PlaybackImage
                src={c.urls.get(resource.id)}
                alt={basename(version.path)}
                onFailure={() => setFailed(true)}
              />
            )}
          </button>
        )}
      </div>
      <div
        className="guide-progress"
        style={{ opacity: motion.opacity, transform: 'scaleX(' + elapsed / length + ')' }}
      />
    </section>
  )
}
