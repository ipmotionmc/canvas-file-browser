import { useEffect, useRef, useState } from 'react'
import { AudioLines, Film, LoaderCircle, Pause, Play } from 'lucide-react'
import { useT } from '../preferences/i18n'
import { assetUrl } from '../sources/runtime'
import { useSeen, useThumbnail } from './thumbnail'
import { VideoPlayer } from '../ui/VideoPlayer'
import { openedVideos } from '../ui/playback'
import './mediaResult.css'

/** Width over height of a shape such as 9:16. Undefined when only the finished file can tell. */
export function shapeOf(ratio?: string) {
  const [w, h] = (ratio ?? '').split(':').map(Number)
  return w > 0 && h > 0 ? w / h : undefined
}
export const fileUrl = (path: string) => assetUrl('local', encodeURIComponent(path))
const shaped = (ratio = 16 / 9) => ({ '--shape': ratio }) as React.CSSProperties
/** Results in one conversation never play over each other. */
function quiet(current: HTMLMediaElement) {
  document.querySelectorAll<HTMLMediaElement>('.made video,.made audio').forEach(other => { if (other !== current) other.pause() })
}

/** Holds the result's place, so the conversation does not jump when it arrives. */
export function MediaPending({ kind, ratio }: { kind: 'image' | 'video' | 'audio'; ratio?: string }) {
  return <span className="made made-pending" data-kind={kind} style={shaped(shapeOf(ratio))} aria-hidden><LoaderCircle className="step-spin" /></span>
}

// An image without a source ignores its aspect ratio and would grow once it loads.
const blank = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
/** The original of a 4K picture takes tens of megabytes once decoded, so the conversation shows a cached thumbnail. */
export function PictureResult({ path, name, shape, fail }: { path: string; name: string; shape?: number; fail: () => void }) {
  const node = useRef<HTMLImageElement>(null)
  const small = useThumbnail(node, path, 'image', 640)
  useEffect(() => { if (small === null) fail() }, [small])
  return <img ref={node} src={small || blank} data-empty={!small || undefined} alt={small ? name : ''} decoding="async" draggable={false} data-shaped={shape ? true : undefined}
    style={shape ? shaped(shape) : undefined} onError={fail} />
}

export function VideoResult({ path, name, ratio }: { path: string; name: string; ratio?: string }) {
  const tr = useT()
  const box = useRef<HTMLDivElement>(null)
  const poster = useThumbnail(box, path, 'video', 640)
  // A clip opened earlier comes back as a player at the same place when the conversation is shown again.
  const [playing, play] = useState(() => openedVideos.has(path))
  const [fresh, setFresh] = useState(false)
  const [failed, fail] = useState(false)
  const [shape, setShape] = useState(shapeOf(ratio))
  return <div ref={box} className="made made-video" style={shaped(shape)}>
    {failed ? <span className="made-failed"><Film />{tr('视频已移动，或无法在这里播放')}</span>
      // The player is created on demand. A long conversation would otherwise hold a decoder for every clip.
      : playing ? <VideoPlayer label={name} src={fileUrl(path)} memory={path} poster={poster || undefined} autoPlay={fresh} keys="focus"
          onPlay={quiet} onError={() => fail(true)}
          onLoadedMetadata={video => { const { videoWidth: w, videoHeight: h } = video; if (w && h) setShape(w / h) }} />
        : <button type="button" aria-label={tr('播放') + ' ' + name} onClick={() => { openedVideos.add(path); setFresh(true); play(true) }}>
            {poster && <img src={poster} alt="" draggable={false} onLoad={event => { if (!shape) setShape(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight) }} />}
            <i><Play fill="currentColor" /></i>
          </button>}
  </div>
}

const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
export function AudioResult({ path, name }: { path: string; name: string }) {
  const tr = useT()
  const audio = useRef<HTMLAudioElement>(null), box = useRef<HTMLDivElement>(null)
  const seen = useSeen(box)
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(0)
  const [failed, fail] = useState(false)
  if (failed) return <div className="made made-audio"><span className="made-failed"><AudioLines />{tr('音频已移动，或无法在这里播放')}</span></div>
  return <div className="made made-audio" ref={box}>
    <audio ref={audio} src={seen ? fileUrl(path) : undefined} preload="metadata" onPlay={event => { quiet(event.currentTarget); setPlaying(true) }} onPause={() => setPlaying(false)}
      onTimeUpdate={event => setAt(event.currentTarget.currentTime)} onEnded={() => setAt(0)} onError={() => fail(true)}
      onLoadedMetadata={event => setLength(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)} />
    <button type="button" aria-label={(playing ? tr('暂停') : tr('播放')) + ' ' + name}
      onClick={() => { const node = audio.current!; if (playing) node.pause(); else void node.play().catch(() => {}) }}>
      {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
    </button>
    <input type="range" min={0} max={length || 1} step={0.01} value={Math.min(at, length || 1)} disabled={!length} aria-label={tr('播放进度')} aria-valuetext={clock(at)}
      style={{ '--at': (length ? at / length * 100 : 0) + '%' } as React.CSSProperties}
      onChange={event => { const next = Number(event.target.value); audio.current!.currentTime = next; setAt(next) }} />
    <time>{clock(at)} / {length ? clock(length) : '–:––'}</time>
  </div>
}
