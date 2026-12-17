import { fileTypeOf } from '@core/types'
import { lazy, Suspense } from 'react'
const SourcePreview = lazy(() => import('./SourcePreview'))
import { AgentMarkdown } from '../../../src/renderer/src/agent/AgentMarkdown'
import { Select } from '../../../src/renderer/src/ui/Select'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { PlaybackImage, usePlaybackMedia } from '../PlaybackMedia'
import { ResourceUrls, attachmentInSnapshot, textOf } from '../resources'
import { basename, type Viewer } from './format'
import { nodePath, type ReplayState } from '../../../src/core/operations'
import {
  csvDelimiter,
  parseCsv,
  parseCsvSchema,
  csvColumns,
  csvValues,
  csvTagColor,
  CSV_FIELD_SYMBOLS,
} from '../../../src/core/csvTable'

export function FileViewer({
  viewer,
  featuredId,
  state,
  snapshot,
  urls,
  onClose,
  onPick,
  onVersion,
  onInteract,
  playing,
  autoPlay,
  clock,
  initialTime,
  poster,
  embeddedDialog,
}: {
  viewer: NonNullable<Viewer>
  featuredId?: string
  state: ReplayState
  snapshot: ReplayState
  urls: ResourceUrls
  onClose: () => void
  onPick: (id: string) => void
  onVersion: (versionId: string) => void
  onInteract?: () => void
  playing: boolean
  autoPlay?: boolean
  clock?: MediaClock
  initialTime?: number
  poster?: string
  embeddedDialog?: boolean
}) {
  const [raw, setRaw] = useState(false),
    [zoomImage, setZoomImage] = useState<string | null>(null)
  const file = state.nodes[viewer.nodeId],
    version = state.versions[viewer.versionId],
    resource = urls.resources[version.resourceId]
  useEffect(() => {
    setRaw(false)
    setZoomImage(null)
  }, [viewer.nodeId, viewer.versionId])
  const featured = featuredId && state.nodes[featuredId]
  const alternative =
    version.unavailable &&
    featured &&
    !featured.deleted &&
    featured.id !== file.id &&
    urls.resources[state.versions[featured.versionIds.at(-1)!]?.resourceId]?.mime.startsWith('video/')
      ? featured
      : null
  const code = fileTypeOf(file.name) === 'code',
    image = resource?.mime.startsWith('image/'),
    video = resource?.mime.startsWith('video/'),
    audio = resource?.mime.startsWith('audio/'),
    readable = resource?.mime.startsWith('text/') || resource?.mime === 'application/json',
    csv = /\.(csv|tsv)$/i.test(file.name)
  useEffect(() => {
    if (zoomImage) {
      const escape = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          setZoomImage(null)
        }
      }
      window.addEventListener('keydown', escape, true)
      return () => window.removeEventListener('keydown', escape, true)
    }
  }, [zoomImage])
  const download = () => {
    const anchor = document.createElement('a')
    anchor.href = urls.download(version.resourceId)
    anchor.download = file.name
    anchor.click()
  }
  return (
    <section
      className="file-viewer"
      role={embeddedDialog ? 'group' : 'dialog'}
      aria-label={`查看文件 ${file.name}`}
      onClick={onInteract}
      onPointerDown={onInteract}
      onWheel={onInteract}
    >
      <header>
        <div>
          <Icon name={code ? 'code' : csv ? 'table' : image ? 'image' : video ? 'film' : 'file'} size={17} />
          <strong>{file.name}</strong>
          <div className="version-strip">
            {file.versionIds.length > 1 && (
              <Select
                label="选择文件历史版本"
                value={version.id}
                onChange={onVersion}
                options={file.versionIds.map((value, index) => ({
                  value,
                  label:
                    'v' +
                    (index + 1) +
                    (index === file.versionIds.length - 1 ? ' · 当前版本' : ' · 之前的版本'),
                  shortLabel: 'v' + (index + 1),
                }))}
              />
            )}
          </div>
        </div>
        <div>
          {(csv || /\.md$/i.test(file.name)) && readable && (
            <button onClick={() => setRaw((v) => !v)}>{raw ? '阅读视图' : '原文'}</button>
          )}
          {resource && (
            <button className="icon-button" aria-label="下载当前文件版本" onClick={download}>
              <Icon name="download" size={15} />
            </button>
          )}
          <button className="icon-button" aria-label="关闭文件预览" onClick={onClose}>
            <Icon name="close" size={17} />
          </button>
        </div>
      </header>
      <div
        className={
          'viewer-content ' + (image || video || audio ? 'media-content' : csv && !raw ? 'table-content' : '')
        }
      >
        {version.unavailable ? (
          <div className="unsupported-file">
            <Icon name="file" size={32} />
            <strong>已保留文件位置，未收录文件内容</strong>
            <p>
              {
                {
                  size: '文件超过单个文件的记录上限',
                  format: '暂不支持这种文件格式',
                  budget: '这段记录的素材容量已满',
                  unreadable: '记录时文件不可读',
                }[version.unavailable.reason]
              }
            </p>
            {alternative && (
              <button className="primary" onClick={() => onPick(alternative.id)}>
                观看推荐成片 · {alternative.name}
              </button>
            )}
          </div>
        ) : code && readable ? (
          <Suspense fallback={<pre className="raw-document">{textOf(resource)}</pre>}>
            <SourcePreview
              state={state}
              id={file.id}
              text={textOf(resource)}
              onPick={onPick}
              onClose={onClose}
            />
          </Suspense>
        ) : image ? (
          <PlaybackImage className="full-image" src={urls.get(version.resourceId)} alt={file.name} />
        ) : video ? (
          <PreviewMedia
            key={version.resourceId}
            video
            src={urls.get(version.resourceId)}
            clock={clock}
            playing={playing}
            autoPlay={autoPlay}
            initialTime={initialTime}
            poster={poster}
          />
        ) : audio ? (
          <PreviewMedia
            key={version.resourceId}
            video={false}
            src={urls.get(version.resourceId)}
            clock={clock}
            playing={playing}
          />
        ) : !readable ? (
          <div className="unsupported-file">
            <Icon name="file" size={32} />
            <strong>这份文件已随回放保存</strong>
            <p>此格式暂不支持直接预览，可以下载当前版本查看。</p>
            <button className="primary" onClick={download}>
              下载文件
            </button>
          </div>
        ) : csv && !raw ? (
          <CsvTable
            text={textOf(resource)}
            snapshot={snapshot}
            csvPath={version.path}
            urls={urls}
            onImage={setZoomImage}
          />
        ) : raw || !/\.md$/i.test(file.name) ? (
          <pre className="raw-document">{textOf(resource)}</pre>
        ) : (
          <article className="markdown-document">
            <AgentMarkdown text={textOf(resource)} />
          </article>
        )}
      </div>
      <footer>
        <span title={`版本捕获时路径：${version.path}`}>{nodePath(state, file.id)}</span>
        <small>
          {version.sequence === 0 ? '起始文件' : 'v' + (file.versionIds.indexOf(version.id) + 1)} ·{' '}
          {((version.unavailable?.size ?? resource.size) / 1024).toFixed(1)} KB
        </small>
      </footer>
      {zoomImage && (
        <div
          className="attachment-lightbox"
          role="dialog"
          aria-label="参考图预览"
          onClick={() => setZoomImage(null)}
        >
          <button className="icon-button" aria-label="关闭参考图预览" onClick={() => setZoomImage(null)}>
            <Icon name="close" />
          </button>
          <PlaybackImage src={zoomImage} alt="分镜参考图" />
        </div>
      )}
    </section>
  )
}
type MediaClock = { time: number; speed: number; seekId?: number }

// OP v1 records the opening of a file, not its native media controls. The
// preview follows elapsed playback time until the viewer takes control.
export function PreviewMedia({
  src: url,
  video,
  clock,
  playing,
  autoPlay,
  initialTime,
  poster,
  sound = false,
  presentation = false,
  presentationRef,
  onPlaybackError,
  onMuted,
}: {
  src: string
  video: boolean
  clock?: MediaClock
  playing: boolean
  autoPlay?: boolean
  initialTime?: number
  poster?: string
  sound?: boolean
  presentation?: boolean
  presentationRef?: React.RefObject<HTMLMediaElement | null>
  onPlaybackError?: () => void
  onMuted?: () => void
}) {
  const ref = useRef<HTMLMediaElement | null>(null)
  const source = usePlaybackMedia(url, onPlaybackError)
  const { src } = source
  useEffect(() => {
    const media = ref.current
    if (!media || !clock) return
    if (!playing) media.pause()
    media.playbackRate = clock.speed
    media.muted = !sound
    let active = true
    if (playing)
      void media.play().catch(async (error) => {
        if (!active || !presentation || error?.name === 'AbortError') return
        if (error?.name === 'NotAllowedError' && !media.muted) {
          media.muted = true
          onMuted?.()
          try {
            await media.play()
            return
          } catch {
            /* Offer the skip action. */
          }
        }
        if (active) source.onError()
      })
    return () => {
      active = false
    }
  }, [playing, clock?.speed, sound, src])
  const lastSeek = useRef(clock?.seekId)
  useLayoutEffect(() => {
    const media = ref.current
    if (!media || !clock || !Number.isFinite(media.duration)) return
    // While a featured clip is playing, its decoder drives the timeline. Apply
    // explicit seeks before the next frame can read the old playback position.
    const jumped = lastSeek.current !== clock.seekId
    lastSeek.current = clock.seekId
    if (presentation && playing && !jumped) return
    const target = Math.min(clock.time, media.duration)
    if (Math.abs(media.currentTime - target) > (playing && !jumped ? 0.35 : 0.03)) media.currentTime = target
  }, [clock, playing, presentation])
  const props = {
    ...source,
    controls: !presentation && (!video || !playing || !clock),
    autoPlay,
    preload: 'auto',
    ref: (el: HTMLMediaElement | null) => {
      ref.current = el
      if (presentationRef) presentationRef.current = el
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      if (!clock && src !== url) return source.onLoadedMetadata(e)
      const target = clock?.time ?? initialTime
      if (target !== undefined) e.currentTarget.currentTime = Math.min(target, e.currentTarget.duration)
    },
  }
  return video ? <video {...props} playsInline poster={poster} /> : <audio {...props} />
}

function TableVideo({ src, name }: { src: string; name: string }) {
  const source = usePlaybackMedia(src)
  return <video {...source} controls playsInline preload="metadata" aria-label={name} />
}

export const CsvTable = memo(function CsvTable({
  text,
  snapshot,
  csvPath,
  urls,
  onImage,
  renderCell,
  focus,
}: {
  text: string
  snapshot: ReplayState
  csvPath: string
  urls: ResourceUrls
  onImage: (url: string) => void
  renderCell?: (value: string) => React.ReactNode
  focus?: { rows: number[]; column?: number }
}) {
  let data: ReturnType<typeof parseCsv>
  try {
    data = parseCsv(text, csvDelimiter(csvPath))
  } catch {
    return <pre className="raw-document">{text}</pre>
  }
  let schema = { version: 1 as const, columns: [] } as ReturnType<typeof parseCsvSchema>
  const schemaVersion = attachmentInSnapshot(snapshot, csvPath, csvPath.split('/').at(-1)! + '.schema.json')
  if (schemaVersion) {
    try {
      schema = parseCsvSchema(JSON.parse(textOf(urls.resources[schemaVersion.resourceId])))
    } catch {
      /* Legacy or malformed schema: infer field types. */
    }
  }
  const columns = csvColumns(data, schema)
  return (
    <table className="replay-csv">
      <colgroup>
        {columns.map((c) => (
          <col
            key={c.index}
            style={{
              width:
                c.width ??
                (c.type === 'attachment'
                  ? 152
                  : c.type === 'number' || c.name === '镜号'
                    ? Math.max(76, c.name.length * 14 + 48)
                    : c.type === 'singleSelect'
                      ? 90
                      : c.type === 'multiSelect'
                        ? 130
                        : data.rows.some((row) => (row[c.index] ?? '').length > 12)
                          ? 210
                          : 122),
            }}
          />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.index}>
              <span>{CSV_FIELD_SYMBOLS[c.type]}</span>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.rows.map((row, index) => (
          <tr key={index} data-emphasis={focus?.rows.includes(index) || undefined}>
            {columns.map((c) => (
              <td key={c.index} data-column-focus={focus?.column === c.index || undefined}>
                {renderCell?.(row[c.index]) ??
                  (c.type === 'attachment' ? (
                    <div className="csv-images">
                      {csvValues(row[c.index]).map((ref) => {
                        const fileVersion = attachmentInSnapshot(snapshot, csvPath, ref)
                        const r = fileVersion && urls.resources[fileVersion.resourceId]
                        return r?.mime.startsWith('image/') ? (
                          <button
                            key={ref}
                            title={ref}
                            onClick={() => onImage(urls.get(fileVersion!.resourceId))}
                          >
                            <PlaybackImage src={urls.get(fileVersion!.resourceId)} alt={basename(ref)} />
                            <span>{basename(ref)}</span>
                          </button>
                        ) : r?.mime.startsWith('video/') ? (
                          <div className="csv-video" key={ref}>
                            <TableVideo src={urls.get(fileVersion!.resourceId)} name={basename(ref)} />
                            <span>{basename(ref)}</span>
                          </div>
                        ) : r ? (
                          <a key={ref} href={urls.download(fileVersion!.resourceId)} download={basename(ref)}>
                            {basename(ref)}
                          </a>
                        ) : (
                          <span className="missing-asset" key={ref}>
                            {ref}
                            <small>此版本的素材未打包</small>
                          </span>
                        )
                      })}
                    </div>
                  ) : c.type === 'singleSelect' || c.type === 'multiSelect' ? (
                    csvValues(row[c.index]).map((v) => (
                      <span
                        key={v}
                        className="csv-tag"
                        style={{
                          color: 'color-mix(in srgb,' + csvTagColor(v) + ' 40%,#112238)',
                          background: csvTagColor(v) + '48',
                        }}
                      >
                        {v}
                      </span>
                    ))
                  ) : (
                    <div className="cell-text" tabIndex={row[c.index]?.length > 50 ? 0 : undefined}>
                      {row[c.index]}
                    </div>
                  ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
})
