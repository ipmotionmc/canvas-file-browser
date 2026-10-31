import { useEffect, useState } from 'react'
import { browserPlayable, entryRevision, type Entry, type FileSource } from '@core/types'
import { fmtSize } from '../canvas/engine'
import { largeImageUrl } from '../canvas/media'

const TEXT_EXT = ['txt', 'md', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'log', 'srt', 'vtt', 'js', 'ts', 'py', 'html', 'css']
const extOf = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase()

interface Props {
  files: Entry[]
  index: number
  source: FileSource
  onIndex: (i: number) => void
  onClose: () => void
}

export function Preview({ files, index, source, onIndex, onClose }: Props) {
  const entry = files[index]
  const [info, setInfo] = useState('')
  const [actual, setActual] = useState(false)   // 图片：适应窗口 / 实际大小

  const revision = entryRevision(entry)
  useEffect(() => { setInfo(''); setActual(false) }, [revision])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'VIDEO' && (e.key === ' ' || e.key.startsWith('Arrow'))) return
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
    <div className={'preview' + (window.desktop.platform === 'darwin' ? ' mac-pad' : '')} role="dialog" aria-modal="true" aria-label={entry.name} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <header className="pv-head">
        <div className="pv-title">
          <span className="pv-name" title={entry.path}>{entry.name}</span>
          <span className="pv-meta">{fmtSize(entry.size)}{info && ' · ' + info} · {new Date(entry.mtime).toLocaleString('zh-CN')}</span>
        </div>
        <div className="pv-actions">
          <span className="pv-count">{index + 1} / {files.length}</span>
          {entry.fileType === 'image' && (
            <button type="button" onClick={() => setActual(a => !a)}>{actual ? '适应窗口' : '实际大小'}</button>
          )}
          <button type="button" onClick={() => window.desktop.open(entry.path)}>用默认应用打开</button>
          <button type="button" onClick={() => window.desktop.reveal(entry.path)}>在文件夹中显示</button>
          <button type="button" className="pv-close" onClick={onClose} aria-label="关闭">✕</button>
        </div>
      </header>

      <div className={'pv-body' + (actual ? ' actual' : '')} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
        <Body key={revision} entry={entry} url={url} playable={playable} actual={actual} setInfo={setInfo} source={source} />
      </div>

      {files.length > 1 && (
        <>
          <button type="button" className="pv-nav prev" aria-label="上一个" onClick={() => onIndex((index - 1 + files.length) % files.length)}>‹</button>
          <button type="button" className="pv-nav next" aria-label="下一个" onClick={() => onIndex((index + 1) % files.length)}>›</button>
        </>
      )}
    </div>
  )
}

function Body({ entry, url, playable, actual, setInfo, source }: { entry: Entry; url: string; playable: boolean; actual: boolean; setInfo: (s: string) => void; source: FileSource }) {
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
      if (!imgUrl) return <p className="pv-loading">生成预览中…</p>
      return <img className={actual ? 'actual' : ''} src={imgUrl} alt={entry.name} draggable={false}
        onLoad={e => setInfo(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}${playable ? '' : ' 预览图'}`)} onError={() => setFailed(true)} />
    case 'video':
      return <video src={url} controls autoPlay
        onLoadedMetadata={e => { const v = e.currentTarget; setInfo(`${v.videoWidth} × ${v.videoHeight} · ${fmtDur(v.duration)}`) }}
        onError={() => setFailed(true)} />
    case 'audio':
      return <div className="pv-audio"><div className="pv-icon audio">{extOf(entry.name).toUpperCase()}</div>
        <audio src={url} controls autoPlay onLoadedMetadata={e => setInfo(fmtDur(e.currentTarget.duration))} onError={() => setFailed(true)} /></div>
    default:
      if (isText) return <pre className="pv-text">{text ?? '读取中…'}</pre>
      return <Fallback entry={entry} msg="这个文件没有内置预览。" />
  }
}

function Fallback({ entry, msg }: { entry: Entry; msg: string }) {
  return (
    <div className="pv-fallback">
      <div className={'pv-icon ' + (entry.fileType ?? 'doc')}>{extOf(entry.name).toUpperCase().slice(0, 5)}</div>
      <p>{msg}</p>
      <button type="button" className="primary" onClick={() => window.desktop.open(entry.path)}>用默认应用打开</button>
    </div>
  )
}

function fmtDur(s: number) {
  if (!isFinite(s)) return ''
  const m = Math.floor(s / 60), sec = Math.round(s % 60)
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}
