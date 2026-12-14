import { useT } from '../preferences/i18n'
import { CreativeProgress } from './CreativeProgress'
import { UserMessage } from '../agent/UserMessage'
import { AgentMarkdown } from '../agent/AgentMarkdown'
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Clapperboard,
  FileSpreadsheet,
  ImageIcon,
  LocateFixed,
  Sparkles,
  Play,
  Copy,
  PenLine,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { SavedMessage } from '@core/cloud'
import type { CreativeRun, Delivery } from '@core/creative'
import { rpc } from '../sources/cloud'
import { useUi } from '../ui/store'
import { toast } from '../ui/ops'
import { useAgent } from '../agent/store'
import { viewAgentFile } from '../agent/actions'

const kinds = {
  image: { label: '图片', Icon: ImageIcon },
  video: { label: '视频', Icon: Clapperboard },
  storyboard: { label: '分镜表', Icon: FileSpreadsheet },
}
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' })
// Metadata requests can be expensive for a long thread with many clips.
function VideoThumb({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [visible, show] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          show(true)
          observer.disconnect()
        }
      },
      { rootMargin: '180px' }
    )
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return <video ref={ref} muted playsInline preload="metadata" src={visible ? url + '#t=0.1' : undefined} />
}
function Result({ file, video }: { file: Delivery; video?: CreativeRun['video'] }) {
  const tr = useT()
  const { Icon, label } = kinds[file.kind]
  const name = file.path.split('/').at(-1)!
  const url = '/api/content?entry=' + encodeURIComponent(file.id)
  async function open(locate = false) {
    const entry = await rpc('locate', file.id)
    if (!entry) return toast('文件已移除，请检查回收站', { kind: 'bad' })
    if (locate) return viewAgentFile({ kind: 'added', path: entry.path, name: entry.name })
    if (useAgent.getState().view === 'conversation') useAgent.getState().setView('split')
    useUi.getState().open([entry], 0)
  }
  const isVideo = file.kind === 'video'
  return (
    <div className={'creative-file ' + file.kind}>
      <button
        className="open-result"
        title={tr('打开') + label + ' ' + name}
        aria-label={name + ' ' + label}
        onClick={() => void open().catch(() => toast('文件暂时无法打开'))}
      >
        {file.kind === 'storyboard' ? (
          <span className="creative-sheet">
            <Icon />
          </span>
        ) : (
          <span className="file-preview">
            {isVideo ? (
              <>
                <VideoThumb url={url} />
                <span className="file-play">
                  <Play fill="currentColor" />
                </span>
                {video && (
                  <span className="file-length">
                    {video.generateAudio ? <Volume2 /> : <VolumeX />}0:
                    {String(video.duration).padStart(2, '0')}
                  </span>
                )}
              </>
            ) : (
              <img alt="" loading="lazy" src={url} />
            )}
          </span>
        )}
        <span className="file-label">
          <b>{file.kind === 'storyboard' ? name : name.includes(' · ') ? name.split(' · ').at(-1) : name}</b>
          {file.kind === 'storyboard' && <small>分镜表 · CSV</small>}
        </span>
      </button>
      <button
        className="locate-result"
        title={'在画布定位 ' + name}
        onClick={() => void open(true).catch(() => toast('暂时无法定位文件'))}
      >
        <LocateFixed />
      </button>
    </div>
  )
}

function CopyAnswer({ answer }: { answer: string }) {
  const tr = useT()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1700)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      title={copied ? tr('已复制') : tr('复制回复')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(answer)
          setCopied(true)
        } catch {
          toast('复制失败，请选择文字后复制')
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
    </button>
  )
}

export function CreativeMessage({ row, reuse }: { row: SavedMessage; reuse: (text: string) => void }) {
  const tr = useT()
  const run = row.run
  const media = run?.outputs.filter((file) => file.kind !== 'storyboard') ?? []
  const sheet = run?.outputs.find((file) => file.kind === 'storyboard')
  return (
    <div className="creative-turn">
      <UserMessage>
        <div className="agent-message-text">{row.text}</div>
      </UserMessage>
      {!run && (
        <div className="saved-only">
          <span>已保存 · 未发送给 Agent</span>
          <button onClick={() => reuse(row.text)}>
            <PenLine />
            {tr('继续编辑')}</button>
        </div>
      )}
      {run && (
        <article className="creative-response" data-state={run.status}>
          <header>
            <span>
              <Sparkles />
            </span>
            创作助手<time>{clock.format(row.at)}</time>
            {run.answer && <CopyAnswer answer={run.answer} />}
          </header>
          {run.answer && <AgentMarkdown text={run.answer} />}
          {!!run.outputs.length && (
            <div className="creative-files">
              {sheet && <Result key={sheet.id} file={sheet} />}
              {!!media.length && (
                <div className="creative-media" data-pair={media.length > 1 || run.action === 'sequence'}>
                  {media.map((file) => (
                    <Result key={file.id} file={file} video={run.video} />
                  ))}
                  {run.action === 'sequence' && run.status === 'running' && media.length === 1 && (
                    <div className="next-clip">
                      <Clapperboard />
                      正在生成视频
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {!(run.status === 'completed' && run.answer && !run.outputs.length) && (
            <CreativeProgress run={run} at={row.at} />
          )}
          {run.error && <p>{run.error}</p>}
          {(run.status === 'failed' || run.status === 'stopped') && (
            <button className="retry-draft" onClick={() => reuse(row.text)}>
              <PenLine />
              放回输入框
            </button>
          )}
        </article>
      )}
    </div>
  )
}
