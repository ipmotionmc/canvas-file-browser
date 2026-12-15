import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FileVersion } from '@core/operations'
import {
  ArrowUpRight,
  LoaderCircle,
  PanelLeftOpen,
  PanelLeftClose,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { basename } from './format'
import { CsvTable, PreviewMedia } from './FileViewer'
import { textOf } from '../resources'
import type { Controller } from './useReplayController'
import type { CanvasSurface } from './Canvas'
import { shotMotion, shotOrigin, type ShotWindow } from './shotMotion'
import '../styles/asset-preview.css'

function DocumentStage({ c, version }: { c: Controller; version: FileVersion }) {
  const { timeline, urls, browseFile, state } = c
  const snapshot = useMemo(() => timeline.atSequence(version.sequence), [timeline, version.sequence])
  const text = useMemo(() => textOf(urls.resources[version.resourceId]), [urls, version.resourceId])
  const open = useCallback(
    () => browseFile({ state, viewer: { nodeId: version.nodeId, versionId: version.id } }),
    [browseFile, state, version.nodeId, version.id]
  )
  return (
    <div className="asset-document" tabIndex={0} aria-label={basename(version.path)}>
      {/\.(csv|tsv)$/i.test(version.path) ? (
        <CsvTable text={text} snapshot={snapshot} csvPath={version.path} urls={urls} onImage={open} />
      ) : (
        <pre>{text.length > 6000 ? text.slice(0, 6000) + '\n…' : text}</pre>
      )}
    </div>
  )
}

/** A single surface moves from a resident file to the stage. Keep the same
 * decoder for warm-up, playback, pause and switching between split/full views. */
export function AssetPreview({
  c,
  surface,
  screening,
  toggle,
}: {
  c: Controller
  surface: React.RefObject<CanvasSurface | null>
  screening: boolean
  toggle: () => void
}) {
  const [sound, setSound] = useState(false)
  const shot = c.preview ?? c.upcoming
  if (!shot) return null
  const version = c.state.versions[shot.versionId]
  if (!version || version.unavailable || c.state.nodes[version.nodeId]?.deleted) return null
  return <Stage key={shot.id} {...{ c, surface, screening, toggle, shot, version, sound, setSound }} />
}

function Stage({
  c,
  surface,
  screening,
  toggle,
  shot,
  version,
  sound,
  setSound,
}: {
  c: Controller
  surface: React.RefObject<CanvasSurface | null>
  screening: boolean
  toggle: () => void
  shot: ShotWindow
  version: FileVersion
  sound: boolean
  setSound: (sound: boolean) => void
}) {
  const active = c.preview === shot
  const film = c.finale === shot
  const resource = c.bundle.resources[version.resourceId]
  const video = resource.mime.startsWith('video/')
  const src = shot.document ? '' : c.urls.get(resource.id)
  const elapsed = Math.max(0, c.time - shot.start)
  const duration = shot.end - shot.start
  const [failure, setFailure] = useState<{ seekId: number; resume: boolean; warm: boolean }>()
  const broken = failure?.seekId === c.seekId
  const [ratio, setRatio] = useState<number>()
  const ready = !!ratio || !!shot.document || broken
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [origin, setOrigin] = useState<ReturnType<typeof shotOrigin>>(null)
  const [quiet, setQuiet] = useState(false)
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const wake = () => {
    clearTimeout(idle.current)
    setQuiet(false)
    if (screening && c.playing) idle.current = setTimeout(() => setQuiet(true), 2200)
  }

  useEffect(() => {
    wake()
    return () => clearTimeout(idle.current)
  }, [screening, c.playing, c.seekId])

  useEffect(() => {
    if (!broken || !active) return
    if (failure.warm) {
      setFailure({ ...failure, warm: false, resume: c.playing })
      c.pause()
    } else if (c.playing) setFailure(undefined)
  }, [broken, active, c.playing])

  // The camera can return to its recorded position under a fully opaque
  // close-up. Measure the exit destination separately while it is covered.
  const returning = !film && elapsed >= duration / 2
  useLayoutEffect(() => {
    if (!active || !ready || !stage.current || !frame.current) return
    const area = stage.current.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = frame.current
    setOrigin(
      shotOrigin(surface.current?.bounds(version.nodeId) ?? null, {
        x: area.left + (area.width - width) / 2,
        y: area.top + (area.height - height) / 2,
        width,
        height,
      })
    )
  }, [active, ready, surface, version.nodeId, screening, ratio, returning])

  const motion = shotMotion(shot, c.time, c.typingFrom.time, c.speed, film, origin)
  const skip = () => c.seek(shot.end, broken ? failure.resume : c.playing)
  const failed = () => {
    setFailure({ seekId: c.seekId, resume: c.playing, warm: !active })
    if (active) c.pause()
  }
  const style = {
    '--asset-ratio': ratio || 16 / 9,
    '--asset-pose': broken ? 'none' : motion.transform,
    '--asset-mat': broken ? 1 : motion.mat,
    '--asset-art': broken ? 1 : motion.art,
    '--asset-tools': broken || !c.playing ? 1 : motion.controls,
  } as React.CSSProperties
  const index = c.previews.indexOf(shot) + 1
  return (
    <section
      className={active ? 'asset-preview' : 'asset-preview warming'}
      aria-label={active ? '作品特写 · ' + shot.label : undefined}
      aria-hidden={!active}
      inert={!active}
      data-document={shot.document}
      data-quiet={quiet && !broken}
      data-origin={origin ? 'canvas' : 'center'}
      onPointerMove={screening ? wake : undefined}
      onFocus={wake}
      style={style}
    >
      <div className="asset-stage" ref={stage}>
        {active && !ready && (
          <span className="asset-buffer" role="status">
            <LoaderCircle size={16} />
            正在载入画面
          </span>
        )}
        <div className="asset-frame" ref={frame} data-ready={ready}>
          {shot.document ? (
            <DocumentStage c={c} version={version} />
          ) : broken ? (
            <div className="asset-error" role="alert">
              这段素材暂时无法播放
              <button onClick={() => c.seek(c.time, failure.resume)}>重新加载</button>
              <button onClick={skip}>跳过</button>
            </div>
          ) : video ? (
            <button
              type="button"
              className="asset-play-surface"
              aria-label={c.playing ? '暂停视频' : '播放视频'}
              onClick={c.play}
              onLoadedDataCapture={(e) => {
                const v = e.target as HTMLVideoElement
                if (v.videoHeight) setRatio(v.videoWidth / v.videoHeight)
              }}
            >
              <PreviewMedia
                video
                playing={active && c.playing}
                sound={active && sound}
                presentation
                presentationRef={c.previewMedia}
                onPlaybackError={failed}
                onMuted={() => setSound(false)}
                src={src}
                clock={{ time: (shot.offset + elapsed) / 1000, speed: c.speed, seekId: c.seekId }}
              />
              {!c.playing && (
                <span aria-hidden>
                  <Play size={22} fill="currentColor" />
                </span>
              )}
            </button>
          ) : (
            <img
              ref={c.previewImage}
              src={src}
              alt={basename(version.path)}
              onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)}
              onError={failed}
            />
          )}
        </div>
      </div>
      <header>
        <span className="shot-number">{film ? '成片' : String(index).padStart(2, '0')}</span>
        <strong>{shot.label}</strong>
        {film && (
          <button
            type="button"
            aria-label={screening ? '显示对话' : '展开成片'}
            title={screening ? '显示对话' : '展开成片'}
            onClick={toggle}
          >
            {screening ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        )}
        <button type="button" aria-label="跳过特写" title="跳过特写" onClick={skip}>
          <X size={17} />
        </button>
      </header>
      <footer>
        <button
          className="asset-filename"
          type="button"
          title={'打开 ' + version.path}
          onClick={() =>
            c.browseFile({ state: c.state, viewer: { nodeId: version.nodeId, versionId: version.id } })
          }
        >
          <span>{basename(version.path)}</span>
          <ArrowUpRight size={14} />
        </button>
        {video && (
          <button
            type="button"
            aria-label={sound ? '静音' : '播放原声'}
            title={sound ? '静音' : '播放原声'}
            onClick={() => setSound(!sound)}
          >
            {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
            {film && (sound ? '原声已开' : '开启原声')}
          </button>
        )}
      </footer>
      {!film && (
        <div className="asset-progress">
          <div style={{ transform: 'scaleX(' + elapsed / duration + ')' }} />
        </div>
      )}
    </section>
  )
}
