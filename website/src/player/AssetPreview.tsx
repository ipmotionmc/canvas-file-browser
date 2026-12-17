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
import { embedded } from '../config'
import { PlaybackImage } from '../PlaybackMedia'
import type { Controller } from './useReplayController'
import type { CanvasSurface } from './Canvas'
import { shotMotion, shotOrigin, type ShotWindow } from './shotMotion'
import { resolveGuidance, type Guidance } from './direction'
import { useTableGuide } from './useTableGuide'
import { GuidedPreview } from './GuidedPreview'
import '../styles/asset-preview.css'

function DocumentStage({
  c,
  version,
  table,
}: {
  c: Controller
  version: FileVersion
  table?: Guidance['table']
}) {
  const { timeline, urls, browseFile, state } = c
  const snapshot = useMemo(() => timeline.atSequence(version.sequence), [timeline, version.sequence])
  const text = useMemo(() => textOf(urls.resources[version.resourceId]), [urls, version.resourceId])
  const open = useCallback(
    () => browseFile({ state, viewer: { nodeId: version.nodeId, versionId: version.id } }),
    [browseFile, state, version.nodeId, version.id]
  )
  const { container, renderCell } = useTableGuide(table, snapshot, version.path, urls, browseFile)
  return (
    <div ref={container} className="asset-document" tabIndex={0} aria-label={basename(version.path)}>
      {/\.(csv|tsv)$/i.test(version.path) ? (
        <CsvTable
          text={text}
          snapshot={snapshot}
          csvPath={version.path}
          urls={urls}
          onImage={open}
          focus={table}
          renderCell={renderCell}
        />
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
  // The film has its own soundtrack. Keep drafting clips and hidden warm-ups
  // quiet. Only explicit viewer choices survive resuming the same film.
  const muteKey = 'replay.filmMuted:' + c.bundle.id
  const [filmSound, setFilmSound] = useState(() => {
    if (embedded) return false
    try {
      return sessionStorage.getItem(muteKey) !== '1'
    } catch {
      return true
    }
  })
  const [clipSound, setClipSound] = useState(false)
  function chooseFilmSound(enabled: boolean) {
    setFilmSound(enabled)
    if (embedded) return
    try {
      if (enabled) sessionStorage.removeItem(muteKey)
      else sessionStorage.setItem(muteKey, '1')
    } catch {
      // Keep the preference in memory if storage is unavailable.
    }
  }
  const shot = c.preview ?? c.upcoming
  if (!shot) return null
  const version = c.state.versions[shot.versionId]
  if (!version || version.unavailable || c.state.nodes[version.nodeId]?.deleted) return null
  if (shot.guidance) {
    if (shot !== c.preview) return null
    const quote = resolveGuidance(c.state, shot.guidance)
    if (quote)
      return (
        <GuidedPreview key={shot.id} {...{ c, surface, shot, version, quote }}>
          {shot.document && <DocumentStage c={c} version={version} table={shot.guidance.table} />}
        </GuidedPreview>
      )
  }
  return (
    <Stage
      key={shot.id}
      {...{ c, surface, screening, toggle, shot, version }}
      sound={shot === c.finale ? filmSound : clipSound}
      setSound={shot === c.finale ? chooseFilmSound : setClipSound}
    />
  )
}

function Stage({
  c,
  surface,
  screening,
  toggle,
  shot,
  version,
  sound: requestedSound,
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
  const [blocked, setBlocked] = useState(false)
  const sound = requestedSound && !blocked
  const soundAction = sound ? '静音' : blocked ? '开启声音' : '播放原声'
  function toggleSound() {
    // Apply the choice during the tap, before user activation expires.
    if (c.previewMedia.current) c.previewMedia.current.muted = sound
    setBlocked(false)
    setSound(!sound)
  }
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
      data-quiet={quiet && !broken && !blocked}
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
                onMuted={() => setBlocked(true)}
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
            <PlaybackImage
              ref={c.previewImage}
              src={src}
              alt={basename(version.path)}
              onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)}
              onFailure={failed}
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
            className={blocked ? 'enable-sound' : undefined}
            aria-label={soundAction}
            title={soundAction}
            onClick={toggleSound}
          >
            {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
            {blocked ? '开启声音' : film && (sound ? '原声已开' : '开启原声')}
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
