import { useT } from '../preferences/i18n'
import { AudioLines } from 'lucide-react'
import { host, desktop, native } from '../sources/runtime'
import { useEffect, useRef, useState } from 'react'
import { useMobile } from '../mobile/nav'
import { browserPlayable, entryRevision, type Entry, type FileSource } from '@core/types'
import { fmtSize } from '../canvas/engine'
import { largeImageUrl } from '../canvas/media'
import type { Shortcut } from './VideoPlayer'
import { VideoReview } from './VideoReview'
import { canTranscribe } from './fileMenu'
import { transcriptMenu } from './ops'
import { canPublish } from '@core/works'
import { share } from '../works/share'

const FILE_KEYS: Shortcut[] = [['↑ / ↓', '上一个 / 下一个文件'], ['Esc', '关闭预览']]

const TEXT_EXT = ['txt', 'md', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'log', 'srt', 'vtt', 'js', 'ts', 'py', 'html', 'css']
const extOf = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase()

interface Props {
  autoPlay?: boolean
  files: Entry[]
  index: number
  source: FileSource
  onIndex: (i: number) => void
  onClose: () => void
}

export function Preview({ autoPlay = true, files, index, source, onIndex, onClose }: Props) {
  const tr = useT()
  const entry = files[index]
  const [info, setInfo] = useState('')
  const mobile = useMobile(), swipe = useRef<{ x: number; y: number } | null>(null)
  const [actual, setActual] = useState(false)   // 图片：适应窗口 / 实际大小

  const revision = entryRevision(entry)
  useEffect(() => { setInfo(''); setActual(false) }, [revision])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('textarea,input,[contenteditable],select')) return
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if ((e.target as HTMLElement)?.closest('audio') && (e.key === ' ' || e.key.startsWith('Arrow'))) return
      // The video player takes space and ← →; ↑ ↓ still move between files.
      const video = entry.fileType === 'video' && browserPlayable(entry.name)
      if (video && (e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return
      // Esc leaves full screen first.
      if (e.key === 'Escape' && document.fullscreenElement) return
      if (e.key === 'Escape' || (e.key === ' ' && entry.fileType !== 'video' && entry.fileType !== 'audio')) { e.preventDefault(); onClose() }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); onIndex((index + 1) % files.length) }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); onIndex((index - 1 + files.length) % files.length) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [entry, index, files.length, onClose, onIndex])

  // 预取相邻图片
  useEffect(() => {
    for (const d of [1, -1]) {
      const n = files[(index + d + files.length) % files.length]
      if (n.fileType === 'image' && browserPlayable(n.name)) new Image().src = source.contentUrl(n)
    }
  }, [index, files, source])

  const url = source.contentUrl(entry)
  const playable = browserPlayable(entry.name)

  return (
    <div className={'preview' + (native && host.platform === 'darwin' ? ' mac-pad' : '')} role="dialog" aria-modal="false" aria-label={entry.name} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <header className="pv-head">
        <div className="pv-title">
          <span className="pv-name" title={entry.path}>{entry.name}</span>
          <span className="pv-meta">{fmtSize(entry.size)}{info && ' · ' + info} · {new Date(entry.mtime).toLocaleString('zh-CN')}</span>
        </div>
        <div className="pv-actions">
          <span className="pv-count">{index + 1} / {files.length}</span>
          {entry.fileType === 'image' && (
            <button type="button" onClick={() => setActual(a => !a)}>{actual ? tr('适应窗口') : tr('实际大小')}</button>
          )}
          {desktop && canTranscribe(entry) && (
            <button type="button" aria-haspopup="menu" title={tr('把说的话转成文字稿和字幕')} onClick={event => void transcriptMenu(entry, event.currentTarget)}>{tr('转文字')}</button>
          )}
          {native && canPublish(entry) && <button type="button" title={tr('发布成链接，别人用浏览器就能打开')} onClick={() => void share(entry)}>{tr('分享')}</button>}
          <button type="button" onClick={() => host.open(entry.path)}>{native?tr('用默认应用打开'):tr('下载文件')}</button>
          {native && <button type="button" onClick={() => host.reveal(entry.path)}>{tr('在文件夹中显示')}</button>}
          <button type="button" className="pv-close" onClick={onClose} aria-label={tr('关闭')}>✕</button>
        </div>
      </header>

      <div className={'pv-body' + (actual ? ' actual' : '')} {...(mobile && ['image', 'video', 'audio'].includes(entry.fileType ?? '') && !actual && {
        onTouchStart: (e: React.TouchEvent) => { swipe.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null },
        onTouchEnd: (e: React.TouchEvent) => {
          const from = swipe.current, to = e.changedTouches[0]
          swipe.current = null
          // The first 24 points belong to the system's own way back.
          if (!from || from.x < 24 || visualViewport!.scale > 1.01) return
          const x = to.clientX - from.x, y = to.clientY - from.y
          if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y) * 1.5 ) {
            // From picture to picture. A table or a text in between is not what a swipe looks for.
            const step = x < 0 ? 1 : files.length - 1
            let next = index
            do next = (next + step) % files.length; while (next !== index && !['image', 'video', 'audio'].includes(files[next].fileType ?? ''))
            if (next !== index) onIndex(next)
          }
          else if (y > 90 && y > Math.abs(x) * 1.5) onClose()
        },
      })} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
        <Body autoPlay={autoPlay} key={revision} entry={entry} url={url} playable={playable} actual={actual} setInfo={setInfo} source={source} />
      </div>

      {files.length > 1 && (
        <>
          <button type="button" className="pv-nav prev" aria-label={tr('上一个')} onClick={() => onIndex((index - 1 + files.length) % files.length)}>‹</button>
          <button type="button" className="pv-nav next" aria-label={tr('下一个')} onClick={() => onIndex((index + 1) % files.length)}>›</button>
        </>
      )}
    </div>
  )
}

function Body({ autoPlay, entry, url, playable, actual, setInfo, source }: { autoPlay: boolean; entry: Entry; url: string; playable: boolean; actual: boolean; setInfo: (s: string) => void; source: FileSource }) {
  const tr = useT()
  const [failed, setFailed] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const [imgUrl, setImgUrl] = useState<string | null>(entry.fileType === 'image' && playable ? url : null)
  const isText = TEXT_EXT.includes(extOf(entry.name))

  // 浏览器解不了的图片（HEIC、TIFF…）用原生侧生成的大图
  useEffect(() => {
    if (entry.fileType !== 'image' || playable) return
    let alive = true, made: string | null = null
    largeImageUrl(source, entry).then(u => {
      if (!alive) { if (u?.startsWith('blob:')) URL.revokeObjectURL(u); return }
      if (u) { made = u; setImgUrl(u) } else setFailed(true)
    })
    return () => { alive = false; if (made) URL.revokeObjectURL(made) }
  }, [entry, playable, source])

  useEffect(() => {
    if (!isText) return
    const ctl = new AbortController()
    fetch(url, { signal: ctl.signal, headers: { Range: 'bytes=0-262143' } })
      .then(r => r.text()).then(t => setText(entry.size > 262144 ? t + '\n\n…（只显示前 256 KB）' : t)).catch(() => {})
    return () => ctl.abort()
  }, [url, isText, entry.size])

  if (failed || (!playable && (entry.fileType === 'video' || entry.fileType === 'audio'))) {
    return <Fallback entry={entry} msg={entry.fileType === 'image' ? '这张图片无法在应用内预览，可以用默认应用打开。' : '这个格式无法在应用内播放，可以用默认应用打开。'} />
  }
  switch (entry.fileType) {
    case 'image':
      if (!imgUrl) return <p className="pv-loading">{tr('生成预览中…')}</p>
      return <img className={actual ? 'actual' : ''} src={imgUrl} alt={entry.name} draggable={false}
        onLoad={e => setInfo(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}${playable ? '' : ' ' + tr('预览图')}`)} onError={() => setFailed(true)} />
    case 'video':
      return <VideoReview entry={entry} url={url} autoPlay={autoPlay} hints={FILE_KEYS}
        onLoadedMetadata={v => setInfo(`${v.videoWidth} × ${v.videoHeight} · ${fmtDur(v.duration)}`)}
        onError={() => setFailed(true)} />
    case 'audio':
      return <div className="pv-audio">
        <div className="pv-track">
          <AudioLines size={26} aria-hidden="true" />
          <div>
            <strong title={entry.name}>{entry.name.replace(/\.[^.]+$/, '')}</strong>
            <span>{extOf(entry.name).toUpperCase()} · {fmtSize(entry.size)}</span>
          </div>
        </div>
        <audio aria-label={entry.name} src={url} controls autoPlay={autoPlay} onLoadedMetadata={e => setInfo(fmtDur(e.currentTarget.duration))} onError={() => setFailed(true)} /></div>
    default:
      if (isText) return <pre className="pv-text">{text ?? '读取中…'}</pre>
      return <Fallback entry={entry} msg="这个文件没有内置预览。" />
  }
}

function Fallback({ entry, msg }: { entry: Entry; msg: string }) {
  const tr = useT()
  return (
    <div className="pv-fallback">
      <div className={'pv-icon ' + (entry.fileType ?? 'doc')}>{extOf(entry.name).toUpperCase().slice(0, 5)}</div>
      <p>{msg}</p>
      <button type="button" className="primary" onClick={() => host.open(entry.path)}>{native?tr('用默认应用打开'):tr('下载文件')}</button>
    </div>
  )
}

function fmtDur(s: number) {
  if (!isFinite(s)) return ''
  const m = Math.floor(s / 60), sec = Math.round(s % 60)
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}
