import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FileVersion } from '@core/operations'
import { ArrowUpRight, Clapperboard, PanelLeftOpen, PanelLeftClose, Play, Volume2, VolumeX, X } from 'lucide-react'
import { basename } from './format'
import { CsvTable, PreviewMedia } from './FileViewer'
import { textOf } from '../resources'
import type { Controller } from './useReplayController'
import '../styles/asset-preview.css'

function DocumentStage({ c, version }: { c: Controller; version: FileVersion }) {
  const { timeline, urls, inspect } = c
  const snapshot = useMemo(() => timeline.atSequence(version.sequence), [timeline, version.sequence])
  const text = useMemo(() => textOf(urls.resources[version.resourceId]), [urls, version.resourceId])
  const open = useCallback(
    () => inspect({ nodeId: version.nodeId, versionId: version.id }),
    [inspect, version.nodeId, version.id]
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

/** Presentation only. A manual file view or a recorded interaction always takes priority. */
export function AssetPreview({
  c,
  screening,
  toggle,
}: {
  c: Controller
  screening: boolean
  toggle?: () => void
}) {
  const [failed, setFailed] = useState<{ id: string; seekId: number; resume: boolean }>()
  const [sound, setSound] = useState(false)
  const current = c.preview
  useEffect(() => {
    // The transport's play action also retries a failed clip.
    if (c.playing) setFailed(undefined)
  }, [c.playing])
  if (!current) return null
  const version = c.state.versions[current.versionId]
  if (!version || version.unavailable || c.state.nodes[version.nodeId]?.deleted) return null
  const resource = c.bundle.resources[version.resourceId]
  const video = resource.mime.startsWith('video/')
  const src = current.document ? '' : c.urls.get(resource.id)
  const elapsed = c.time - current.start
  const duration = current.end - current.start
  const broken = failed?.id === current.id && failed.seekId === c.seekId
  const skip = () => c.seek(current.end, broken ? failed.resume : c.playing)
  return (
    <section className="asset-preview" aria-label={'作品特写 · ' + current.label} key={current.id} data-document={current.document}>
      <div className="asset-stage">
        {current.document ? (
          <DocumentStage c={c} version={version} />
        ) : broken ? (
          <div className="asset-error" role="alert">
            这段素材暂时无法播放
            <button onClick={() => c.seek(c.time, failed.resume)}>重新加载</button>
            <button onClick={skip}>跳过</button>
          </div>
        ) : video ? (
          <button
            type="button"
            className="asset-play-surface"
            aria-label={c.playing ? '暂停视频' : '播放视频'}
            onClick={c.play}
          >
            <PreviewMedia
              video
              playing={c.playing}
              sound={sound}
              presentation
              presentationRef={c.previewMedia}
              onPlaybackError={() => {
                c.pause()
                setFailed({ id: current.id, seekId: c.seekId, resume: c.playing })
              }}
              onMuted={() => setSound(false)}
              src={src}
              clock={{ time: (current.offset + elapsed) / 1000, speed: c.speed, seekId: c.seekId }}
            />
            {!c.playing && (
              <span aria-hidden>
                <Play size={22} fill="currentColor" />
              </span>
            )}
          </button>
        ) : (
          <img src={src} alt={basename(version.path)} />
        )}
      </div>
      <header>
        <Clapperboard size={15} aria-hidden />
        <span>{toggle ? '成片' : current.document ? '创作文件' : '作品特写'}</span>
        <strong>{current.label}</strong>
        {toggle && (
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
          onClick={() => c.inspect({ nodeId: version.nodeId, versionId: version.id })}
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
            {toggle && (sound ? '原声已开' : '开启原声')}
          </button>
        )}
      </footer>
      <div className="asset-progress">
        <div style={{ transform: 'scaleX(' + elapsed / duration + ')' }} />
      </div>
    </section>
  )
}
