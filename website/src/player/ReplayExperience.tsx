import { jobActive } from '@core/media'
import type { ReplayMedia } from '../replayMedia'
import { fileTypeOf } from '@core/types'
import { GenerationHistory } from './GenerationHistory'
import { usePreferences } from '../../../src/renderer/src/preferences/store'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  CodeXml,
  Download,
  Folder,
  FolderOpen,
  MessagesSquare,
  Play,
  RectangleHorizontal,
  X,
} from 'lucide-react'
import { presentationAt, type ReplayBundle } from '@core/operations'
import type { StartMode } from '../App'
import { shareOnly, type ReplayCase } from '../cases'
import { ShareLink } from '../ShareLink'
import { Cover } from '../Gallery'
import { embedded } from '../config'
import { viewerFile } from './format'
import { useReplayController, type Controller } from './useReplayController'
import { Canvas, type CanvasSurface } from './Canvas'
import { Closing, FilmLead, Opening } from './StudioTitles'
import { worldRect } from './geometry'
import { Chat } from './Chat'
import { FileViewer } from './FileViewer'
import { FileInspection } from './FileInspection'
import { AssetPreview } from './AssetPreview'
import { framingCue } from './cameraDirection'
import { videoPosterLoader } from './videoPosters'
import { useWatchPosition } from './watchPosition'
import { useReplayScreen } from './useReplayScreen'
import { Transport } from './Transport'
import { PlayerPanels } from './PlayerPanels'
import '../styles/player.css'
import '../styles/content.css'

interface Props {
  initialBundle: ReplayBundle
  start: StartMode
  local?: boolean
  offline?: boolean
  media?: ReplayMedia
  item?: ReplayCase
  filename?: string
  chapterImages?: Record<string, string>
  onExit: () => void
}

export function Experience({
  initialBundle,
  start,
  item,
  filename,
  onExit,
  local,
  media,
  offline,
  chapterImages,
}: Props) {
  // The public site is currently Chinese. Keep shared labels consistent without writing desktop preferences.
  useEffect(() => {
    usePreferences.setState({ locale: 'zh-CN' })
  }, [])
  const c = useReplayController(initialBundle, start, media, chapterImages ?? item?.chapterImages)
  const screen = useReplayScreen(c)
  const savePosition = useWatchPosition(
    embedded || local || offline || start === 'film' ? undefined : item,
    c
  )
  const projectName = c.state.nodes[c.state.rootId].name
  const title =
    item?.name ||
    (c.bundle.id.startsWith('auto-') ? projectName + ' · 创作过程' : c.bundle.title || projectName)
  if (!c.entered) {
    return item ? (
      <Cover item={item} play={c.play} />
    ) : (
      <main className="import-cover">
        <h1>{title}</h1>
        <button className="primary" onClick={c.play}>
          <Play size={17} />
          播放创作过程
        </button>
      </main>
    )
  }
  return (
    <main className="experience" data-share={shareOnly} ref={c.player} aria-label="创作回放">
      {!embedded && (
        <header className="player-topbar">
          {!offline && (
            <button
              aria-label={local ? '返回创作历史' : '返回创作案例'}
              onClick={() => {
                savePosition()
                onExit()
              }}
              className="exit"
            >
              <ArrowLeft size={18} />
              <span>{local ? '创作历史' : '创作案例'}</span>
            </button>
          )}
          <h1 title={title}>{title}</h1>
          <span className="source-label">
            {offline
              ? '离线回放'
              : local
                ? '本机记录'
                : !item
                  ? '导入回放'
                  : item.real
                    ? '真实录制'
                    : '示例回放'}
          </span>
          <div className="player-actions">
            <button onClick={() => c.openPanel('files')} aria-label="成果文件" title="成果文件">
              <FolderOpen size={16} />
              <span>成果文件</span>
            </button>
            {shareOnly && item && <ShareLink item={item} />}
            {!offline && !shareOnly && (
              <button onClick={c.download} aria-label="导出回放" title="导出回放">
                <Download size={16} />
                <span>导出</span>
              </button>
            )}
            {!local && !offline && !shareOnly && (
              <button onClick={() => c.openPanel('embed')} aria-label="嵌入官网" title="嵌入官网">
                <CodeXml size={17} />
                <span>嵌入</span>
              </button>
            )}
          </div>
        </header>
      )}
      {c.inspection && (
        <FileInspection
          c={c}
          inspection={c.inspection}
          cover={
            offline && c.finale
              ? chapterImages?.[c.finale.id]
              : item?.filmFile && import.meta.env.BASE_URL + 'covers/' + item.cover + '.webp'
          }
        />
      )}
      <Workspace c={c} start={start} screen={screen} />
      <Transport c={c} screen={screen} />
      {c.panel && <PlayerPanels c={c} item={item} filename={filename} />}
      {c.notice && (
        <div className="toast" role="status">
          <Check size={16} />
          {c.notice}
          <button aria-label="关闭提示" onClick={() => c.setNotice('')}>
            <X size={14} />
          </button>
        </div>
      )}
    </main>
  )
}

function Workspace({
  c,
  start,
  screen,
}: {
  c: Controller
  start: StartMode
  screen: ReturnType<typeof useReplayScreen>
}) {
  const { state, viewer, urls, bundle, inspect, cameraAction } = c
  const videoPoster = useMemo(
    () => videoPosterLoader(bundle.presentation.segments, c.chapterImages),
    [bundle, c.chapterImages]
  )
  const hasChat = useMemo(
    () => bundle.operations.some((op) => op.type === 'message.created' || op.type === 'tool.updated'),
    [bundle]
  )
  const firstFile = useMemo(() => {
    const op = bundle.operations.find(
      (op) => op.type === 'fs.committed' && op.data.changes.some((change) => change.type === 'file.written')
    )
    return op ? presentationAt(c.segments, op.at) : null
  }, [bundle, c.segments])
  const [chat, setChat] = useState(hasChat && start !== 'film')
  const [shotChat, setShotChat] = useState<string>()
  const [split, setSplit] = useState(32)
  const [compactFilm, setCompactFilm] = useState(false)
  const surface = useRef<CanvasSurface>(null)
  const firstActivity = useMemo(() => {
    const job = bundle.operations.find((op) => op.type === 'generation.updated' || op.type === 'fs.committed')
    return job ? presentationAt(c.segments, job.at) : 0
  }, [bundle, c.segments])
  const available = !viewer && c.manualViewer === undefined && !c.manualCamera
  const screening = !!c.finale && c.preview === c.finale && !compactFilm && available
  const closing = !!c.finale && c.finished && available
  const cinema = screening || closing
  // On small screens a close-up temporarily takes the canvas tab. Restore
  // the viewer's previous choice when the shot ends.
  const showChat = !cinema && (c.preview && available ? shotChat === c.preview.id : chat)
  function chooseChat(enabled: boolean) {
    setChat(enabled)
    setShotChat(enabled ? c.preview?.id : undefined)
  }
  const version = viewer && state.versions[viewer.versionId]
  const snapshot = useMemo(
    () => version && c.timeline.atSequence(version.sequence),
    [c.timeline, version?.id]
  )
  const root = state.nodes[state.rootId]
  const sources = useMemo(
    () =>
      Object.values(state.nodes).filter(
        (n) =>
          n.kind === 'file' &&
          !n.deleted &&
          fileTypeOf(n.name) === 'code' &&
          !state.versions[n.versionIds.at(-1)!].unavailable
      ),
    [state]
  )
  useEffect(() => {
    if (viewer) setChat(false)
    if (!c.preview) setShotChat(undefined)
  }, [viewer?.nodeId, viewer?.versionId, c.preview?.id])
  function onOpen(id: string, versionId?: string) {
    const node = state.nodes[id]
    if (!node || node.deleted) return
    if (node.kind === 'file' && c.preview && available) {
      c.browseFile({ state, viewer: versionId ? { nodeId: id, versionId } : viewerFile(state, id) })
      return
    }
    setChat(false)
    if (node.kind === 'file') inspect(versionId ? { nodeId: id, versionId } : viewerFile(state, id))
    else {
      inspect(null)
      const r = worldRect(state, id)
      cameraAction({ x: r.x + r.width / 2, y: r.y + r.height / 2, zoom: 1.3 })
    }
  }
  const resize = (n: number) => setSplit(Math.max(24, Math.min(48, n)))
  return (
    <div
      className="workspace"
      data-joined={shareOnly && !embedded && hasChat && !cinema && !viewer}
      data-chat={showChat}
      data-from-chat={hasChat && chat}
      data-screening={screening}
      data-cinema={cinema}
      data-canvas-only={!hasChat}
      style={{ '--split': split + '%' } as React.CSSProperties}
    >
      {hasChat && (
        <div className="workspace-agents" inert={cinema}>
          <div className="mobile-tabs">
            <button aria-pressed={showChat} onClick={() => chooseChat(true)}>
              <MessagesSquare size={15} />
              对话
            </button>
            <button aria-pressed={!showChat} onClick={() => chooseChat(false)}>
              <Folder size={15} />
              {viewer ? '文件预览' : '画布'}
            </button>
            <button className="landscape-action" onClick={screen.landscape}>
              <RectangleHorizontal size={16} />
              横屏双栏
            </button>
          </div>
          <Chat
            guidance={available ? c.preview?.guidance : undefined}
            state={state}
            operations={bundle.operations}
            segments={c.segments}
            time={c.time}
            playing={c.playing}
            original={c.original}
            typingFrom={c.typingFrom}
            onOpen={onOpen}
            onSeek={c.seek}
          />
          <div
            className="split"
            role="separator"
            tabIndex={0}
            aria-label="调整对话宽度"
            aria-orientation="vertical"
            aria-valuemin={24}
            aria-valuemax={48}
            aria-valuenow={Math.round(split)}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
              const r = e.currentTarget.closest('.workspace')!.getBoundingClientRect()
              resize((100 * (e.clientX - r.left)) / r.width)
            }}
            onDoubleClick={() => setSplit(32)}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.stopPropagation()
                e.preventDefault()
                resize(split + (e.key === 'ArrowLeft' ? -2 : 2))
              }
            }}
          />
        </div>
      )}
      <section className="canvas-column">
        {!viewer && (
          <div className="workspace-tabs" inert={cinema}>
            <span className="project-path" title={root.name}>
              <Folder size={16} fill="#aacbff" stroke="#538df0" />
              <span>{root.name}</span>
            </span>
            <GenerationHistory c={c} />
            {!!sources.length && (
              <button
                className="open-code"
                aria-label="查看项目代码"
                title="查看当前时刻的代码"
                onClick={() => onOpen(sources[0].id)}
              >
                <CodeXml size={16} />
                代码 <span>{sources.length}</span>
              </button>
            )}
            <button
              className="canvas-count"
              title="浏览当前文件和起始目录"
              onClick={() => c.openPanel('current-files')}
            >
              {Object.values(state.nodes).filter((n) => n.kind === 'file' && !n.deleted).length} 个文件
            </button>
          </div>
        )}
        <div className="stage-window">
          <div className="scene" inert={cinema || !!(available && c.preview)}>
            <Canvas
              ref={surface}
              frame={bundle.initial.nodes[bundle.initial.rootId].rect}
              animate={c.playing}
              accents={c.accents}
              state={state}
              urls={urls}
              camera={c.camera}
              videoPoster={videoPoster}
              cue={available ? framingCue(c.previews, c.finale, state, c.time, c.seekId, c.speed) : undefined}
              onCamera={cameraAction}
              onOpen={onOpen}
            />
            {!viewer &&
              Object.keys(state.nodes).length === 1 &&
              !Object.values(state.generations ?? {}).some(jobActive) &&
              (c.finale && firstFile !== null && firstActivity >= 1400 && c.time < firstActivity ? (
                <Opening c={c} until={firstActivity} firstFile={firstFile} />
              ) : (
                <div className="empty-board">
                  <Folder size={30} />
                  {firstFile === null ? '这段记录未收录文件' : '文件会随创作过程出现'}
                  {firstFile !== null && firstFile - c.time > 2000 && (
                    <button onClick={() => c.seek(firstFile)}>跳到第一个文件</button>
                  )}
                </div>
              ))}
            {viewer && version && snapshot && (
              <FileViewer
                key={viewer.nodeId}
                viewer={viewer}
                featuredId={bundle.presentation.featuredNodeIds?.[0]}
                state={state}
                snapshot={snapshot}
                urls={urls}
                clock={
                  c.manualViewer === undefined
                    ? { time: Math.max(0, c.time - c.previewStart) / 1000, speed: c.speed }
                    : undefined
                }
                autoPlay={start === 'film' && !!c.manualViewer && c.time === c.duration}
                onClose={() => inspect(null)}
                onPick={onOpen}
                onVersion={(versionId) => inspect({ nodeId: viewer.nodeId, versionId })}
                onInteract={() => {
                  if (c.playing) inspect(viewer)
                }}
                playing={c.playing}
              />
            )}
          </div>
          {available && <FilmLead c={c} />}
          {available && (
            <AssetPreview
              c={c}
              surface={surface}
              screening={screening}
              toggle={() => setCompactFilm(!compactFilm)}
            />
          )}
        </div>
      </section>
      {closing && (
        <Closing
          c={c}
          explore={() => {
            chooseChat(false)
            c.dismissFinish()
          }}
        />
      )}
    </div>
  )
}
