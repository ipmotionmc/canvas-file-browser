import { useEffect, useRef, useState } from 'react'
import { Keyboard, Maximize, MessageSquarePlus, Minimize, Pause, Play, Repeat, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useT } from '../preferences/i18n'
import { clock, readSound, savedPosition, savePosition, saveSound } from './playback'
import './videoPlayer.css'

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]
export type Shortcut = readonly [keys: string, action: string]
export const PLAYER_SHORTCUTS: Shortcut[] = [
  ['空格 / K', '播放 / 暂停'],
  ['← / →', '后退 / 前进 5 秒'],
  ['J / L', '后退 / 前进 10 秒'],
  [', / .', '上一帧 / 下一帧'],
  ['Home / End', '跳到开头 / 结尾'],
  ['1 – 9', '跳到 10% – 90%'],
  ['< / >', '减速 / 加速'],
  ['M', '静音'],
  ['F', '全屏'],
]
const REVIEW_KEY: Shortcut = ['N', '暂停并写批注']
/** Clicks on the bar must not move focus off the player, or the keys would stop reaching it. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()
// Text fields, other controls and other players keep their own keys.
const OWN_KEYS = '.vp,input,textarea,select,[contenteditable]:not([contenteditable=false]),button,a[href],[role=menuitem],[role=option],[role=tab]'

/** What the page around the player can do with it, such as a review list jumping to a note. */
export interface PlayerControl {
  seek(t: number): void
  play(): void
  pause(): void
  time(): number
  focus(): void
}
/** Review notes: where they sit on the bar, and what N and the note button do. */
export interface PlayerReview {
  marks: { id: string; t: number; text: string }[]
  /** Called paused, with the moment the note is about. */
  annotate(t: number): void
}

interface Props {
  src: string
  label: string
  /** Where this video's place is remembered, usually its path. */
  memory?: string
  autoPlay?: boolean
  poster?: string
  /** "window": keys work anywhere outside text fields, for the one player filling the preview. "focus": only while this player has focus, for one among many. */
  keys: 'window' | 'focus'
  /** More keys shown in the shortcut list, such as switching files. */
  hints?: Shortcut[]
  className?: string
  onLoadedMetadata?: (video: HTMLVideoElement) => void
  onPlay?: (video: HTMLVideoElement) => void
  onError?: () => void
  onEnded?: () => void
  onPause?: () => void
  onSeeked?: (video: HTMLVideoElement) => void
  review?: PlayerReview
  /** Drawn over the picture and under the controls, sized to the picture exactly. */
  overlay?: React.ReactNode
  control?: React.RefObject<PlayerControl | null>
}

export function VideoPlayer({ src, label, memory, autoPlay = false, poster, keys, hints = [], className, onLoadedMetadata, onPlay, onError, onEnded, onPause, onSeeked, review, control, overlay }: Props) {
  const tr = useT()
  const root = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(NaN)
  const [buffered, setBuffered] = useState(0)
  const [sound, setSound] = useState(() => readSound(localStorage))
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState(false)
  const [full, setFull] = useState(false)
  const [aspect, setAspect] = useState(16 / 9)
  const [menu, setMenu] = useState<'rate' | 'keys' | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [awake, setAwake] = useState(true)
  const [note, setNote] = useState<{ text: string; id: number } | null>(null)
  const frame = useRef(1 / 30), lastSave = useRef(0), scrub = useRef<{ resume: boolean } | null>(null), sleep = useRef(0)

  function remember() {
    const v = video.current
    if (memory && v && Number.isFinite(v.duration)) savePosition(localStorage, memory, v.currentTime, v.duration)
    lastSave.current = Date.now()
  }
  function say(text: string) {
    setNote({ text, id: Date.now() })
  }
  function wake() {
    setAwake(true)
    clearTimeout(sleep.current)
    sleep.current = window.setTimeout(() => setAwake(false), 2200)
  }
  useEffect(() => () => clearTimeout(sleep.current), [])
  // Opened from a card in the conversation: the keys go to it right away.
  useEffect(() => { if (autoPlay && keys === 'focus') root.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 800)
    return () => clearTimeout(timer)
  }, [note])

  // Save the place on the way out: switching conversations, files or projects unmounts the player.
  useEffect(() => {
    window.addEventListener('pagehide', remember)
    return () => { window.removeEventListener('pagehide', remember); remember() }
  }, [memory, src])

  useEffect(() => {
    const v = video.current
    if (!v) return
    v.volume = sound.volume
    v.muted = sound.muted
  }, [])

  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === root.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  // The length of one frame, from consecutive frames shown while playing. Stepping by it lands on the next frame of 24, 25 or 60 fps alike.
  useEffect(() => {
    const v = video.current
    if (!v?.requestVideoFrameCallback) return
    let last: { frames: number; time: number } | undefined, id = 0
    const tick = (_: number, m: VideoFrameCallbackMetadata) => {
      const step = last && m.presentedFrames - last.frames === 1 ? m.mediaTime - last.time : 0
      if (step > 1 / 250 && step < 1 / 5) frame.current = step
      last = { frames: m.presentedFrames, time: m.mediaTime }
      id = v.requestVideoFrameCallback(tick)
    }
    id = v.requestVideoFrameCallback(tick)
    return () => v.cancelVideoFrameCallback(id)
  }, [src])

  function toggle() {
    const v = video.current!
    if (v.paused || v.ended) void v.play().catch(() => {})
    else v.pause()
  }
  function seek(to: number) {
    const v = video.current!
    if (!Number.isFinite(v.duration)) return
    v.currentTime = Math.min(v.duration, Math.max(0, to))
    setAt(v.currentTime)
  }
  function skip(by: number) {
    seek(video.current!.currentTime + by)
    say((by > 0 ? '+' : '−') + Math.abs(by) + ' ' + tr('秒'))
  }
  function step(direction: 1 | -1) {
    const v = video.current!
    v.pause()
    seek(v.currentTime + direction * frame.current)
    say(direction > 0 ? tr('下一帧') : tr('上一帧'))
  }
  function annotate() {
    const v = video.current
    if (!v || !review) return
    v.pause()
    review.annotate(v.currentTime)
  }
  if (control) control.current = {
    seek: t => { const v = video.current; if (v) { v.pause(); seek(t) } },
    play: () => { void video.current?.play().catch(() => {}) },
    pause: () => video.current?.pause(),
    time: () => video.current?.currentTime ?? 0,
    focus: () => root.current?.focus({ preventScroll: true }),
  }
  function changeSound(next: Partial<typeof sound>) {
    const v = video.current!
    const value = { ...sound, ...next }
    // Raising the volume of a muted video means the viewer wants to hear it.
    if (next.volume !== undefined && next.volume > 0 && next.muted === undefined) value.muted = false
    v.volume = value.volume
    v.muted = value.muted
    setSound(value)
    saveSound(localStorage, value)
  }
  function changeRate(next: number) {
    video.current!.playbackRate = next
    setRate(next)
    say(next + '×')
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void root.current?.requestFullscreen().catch(() => {})
  }

  function key(event: KeyboardEvent | React.KeyboardEvent) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target as HTMLElement
    const inside = root.current?.contains(target)
    if (keys === 'window') {
      // A hidden preview, or a key meant for a field or another control, is left alone.
      if (!root.current?.getClientRects().length) return
      if (!inside && target?.closest?.(OWN_KEYS)) return
    }
    if (inside && target !== root.current && target.closest('input')) return
    const v = video.current
    if (!v) return
    const code = event.code
    const handled = (() => {
      if (code === 'Space' || code === 'KeyK') toggle()
      else if (code === 'ArrowLeft') skip(-5)
      else if (code === 'ArrowRight') skip(5)
      else if (code === 'KeyJ') skip(-10)
      else if (code === 'KeyL') skip(10)
      else if (code === 'Comma' && event.shiftKey) changeRate(RATES[Math.max(0, RATES.indexOf(rate) - 1)] ?? 1)
      else if (code === 'Period' && event.shiftKey) changeRate(RATES[Math.min(RATES.length - 1, RATES.indexOf(rate) + 1)] ?? 1)
      else if (code === 'Comma') step(-1)
      else if (code === 'Period') step(1)
      else if (code === 'Home') seek(0)
      else if (code === 'End') seek(v.duration)
      else if (/^(Digit|Numpad)[0-9]$/.test(code)) seek(v.duration * Number(code.slice(-1)) / 10)
      else if (code === 'KeyM') { changeSound({ muted: !sound.muted }); say(sound.muted ? tr('取消静音') : tr('静音')) }
      else if (code === 'KeyF') fullscreen()
      else if (code === 'KeyN' && review) annotate()
      else if (event.key === '?') setMenu(menu === 'keys' ? null : 'keys')
      else if (code === 'Escape' && menu) setMenu(null)
      else return false
      return true
    })()
    if (!handled) return
    event.preventDefault()
    event.stopPropagation()
    wake()
  }
  const latest = useRef(key)
  latest.current = key
  useEffect(() => {
    if (keys !== 'window') return
    // Ahead of the preview's own keys, which would otherwise switch files on ← and →.
    const listener = (event: KeyboardEvent) => latest.current(event)
    window.addEventListener('keydown', listener, true)
    return () => window.removeEventListener('keydown', listener, true)
  }, [keys])

  function fraction(clientX: number) {
    const box = bar.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width))
  }
  const VolumeIcon = sound.muted || sound.volume === 0 ? VolumeX : sound.volume < 0.5 ? Volume1 : Volume2
  const idle = playing && !awake && !menu && hover === null
  const progress = Number.isFinite(length) && length > 0 ? at / length : 0

  return <div ref={root} className={'vp' + (className ? ' ' + className : '')} tabIndex={0} role="group" aria-label={label}
    data-idle={idle || undefined} data-full={full || undefined}
    onKeyDown={keys === 'focus' ? event => key(event) : undefined}
    onPointerMove={wake} onPointerLeave={() => setAwake(false)}>
    <div className="vp-stage" style={{ '--aspect': aspect } as React.CSSProperties}>
      <video ref={video} src={src} poster={poster} playsInline preload="metadata" loop={loop}
        onClick={() => { setMenu(null); toggle() }} onDoubleClick={fullscreen}
        onPlay={event => { setPlaying(true); wake(); onPlay?.(event.currentTarget) }}
        onPause={() => { setPlaying(false); setAwake(true); remember(); onPause?.() }}
        onEnded={() => { setPlaying(false); setAwake(true); remember(); onEnded?.() }}
        onSeeked={event => { remember(); onSeeked?.(event.currentTarget) }}
        onTimeUpdate={event => {
          const v = event.currentTarget
          setAt(v.currentTime)
          if (Date.now() - lastSave.current > 5000) remember()
        }}
        onProgress={event => {
          const v = event.currentTarget, ranges = v.buffered
          for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= v.currentTime + 0.5) setBuffered(ranges.end(i))
        }}
        onDurationChange={event => setLength(event.currentTarget.duration)}
        onLoadedMetadata={event => {
          const v = event.currentTarget
          if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight)
          setLength(v.duration)
          const resume = memory ? savedPosition(localStorage, memory, v.duration) : 0
          if (resume) { v.currentTime = resume; setAt(resume); say(tr('从 {t} 继续').replace('{t}', clock(resume))) }
          if (autoPlay) void v.play().catch(() => {})
          onLoadedMetadata?.(v)
        }}
        onError={onError} />
      {!playing && <button type="button" className="vp-big" tabIndex={-1} aria-label={tr('播放')} onMouseDown={keepFocus} onClick={toggle}><Play fill="currentColor" /></button>}
      {overlay}
      {note && <output key={note.id} className="vp-note">{note.text}</output>}
      {menu === 'keys' && <div className="vp-keys" role="dialog" aria-label={tr('快捷键')}>
        <h4>{tr('快捷键')}</h4>
        <dl>{[...PLAYER_SHORTCUTS, ...(review ? [REVIEW_KEY] : []), ...hints].map(([keys, action]) => <div key={keys}><dt>{tr(keys)}</dt><dd>{tr(action)}</dd></div>)}</dl>
      </div>}
      <div className="vp-controls" onMouseDown={keepFocus}>
        <div ref={bar} className="vp-bar" role="slider" tabIndex={-1} aria-label={tr('播放进度')}
          aria-valuemin={0} aria-valuemax={Number.isFinite(length) ? length : 0} aria-valuenow={at} aria-valuetext={clock(at)}
          style={{ '--at': progress * 100 + '%', '--loaded': (Number.isFinite(length) && length ? buffered / length * 100 : 0) + '%' } as React.CSSProperties}
          onPointerDown={event => {
            if (event.button !== 0 || !Number.isFinite(length)) return
            event.currentTarget.setPointerCapture(event.pointerId)
            const v = video.current!
            scrub.current = { resume: !v.paused }
            v.pause()
            seek(fraction(event.clientX) * length)
          }}
          onPointerMove={event => {
            setHover(fraction(event.clientX))
            if (scrub.current) seek(fraction(event.clientX) * length)
          }}
          onPointerUp={() => {
            if (scrub.current?.resume) void video.current!.play().catch(() => {})
            scrub.current = null
          }}
          onPointerLeave={() => { if (!scrub.current) setHover(null) }}>
          <i className="vp-track" />
          {review && Number.isFinite(length) && length > 0 && review.marks.map(mark =>
            <i key={mark.id} className="vp-mark" style={{ left: Math.min(1, mark.t / length) * 100 + '%' }} title={clock(mark.t) + ' ' + mark.text} />)}
          {hover !== null && Number.isFinite(length) && <span className="vp-hover" style={{ left: hover * 100 + '%' }}>{clock(hover * length)}</span>}
        </div>
        <div className="vp-row">
          <button type="button" tabIndex={-1} aria-label={playing ? tr('暂停') : tr('播放')} title={(playing ? tr('暂停') : tr('播放')) + ' (K)'} onClick={toggle}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <div className="vp-volume">
            <button type="button" tabIndex={-1} aria-label={sound.muted ? tr('取消静音') : tr('静音')} title={(sound.muted ? tr('取消静音') : tr('静音')) + ' (M)'}
              onClick={() => changeSound({ muted: !sound.muted })}><VolumeIcon /></button>
            <input type="range" tabIndex={-1} min={0} max={1} step={0.05} aria-label={tr('音量')} value={sound.muted ? 0 : sound.volume}
              style={{ '--at': (sound.muted ? 0 : sound.volume) * 100 + '%' } as React.CSSProperties}
              onChange={event => changeSound({ volume: Number(event.target.value) })}
              // Hand the keys back to the player, so ← and → seek again instead of moving the volume.
              onPointerUp={() => root.current?.focus({ preventScroll: true })} />
          </div>
          <time>{clock(at)} <span>/ {clock(length)}</span></time>
          <span className="vp-gap" />
          {review && <button type="button" tabIndex={-1} className="vp-annotate" aria-label={tr('暂停并写批注')} title={tr('暂停并写批注') + ' (N)'} onClick={annotate}>
            <MessageSquarePlus /><span>{tr('批注')}</span>
          </button>}
          <button type="button" tabIndex={-1} className="vp-loop" aria-pressed={loop} aria-label={tr('循环播放')} title={tr('循环播放')} onClick={() => setLoop(!loop)}><Repeat /></button>
          <div className="vp-rate">
            <button type="button" tabIndex={-1} aria-label={tr('播放速度')} aria-expanded={menu === 'rate'} title={tr('播放速度') + ' (< / >)'}
              onClick={() => setMenu(menu === 'rate' ? null : 'rate')}>{rate}×</button>
            {menu === 'rate' && <div className="vp-menu" role="menu">
              {[...RATES].reverse().map(value => <button type="button" role="menuitemradio" aria-checked={value === rate} tabIndex={-1} key={value}
                onClick={() => { changeRate(value); setMenu(null) }}>{value}×</button>)}
            </div>}
          </div>
          <button type="button" tabIndex={-1} className="vp-help" aria-label={tr('快捷键')} aria-expanded={menu === 'keys'} title={tr('快捷键') + ' (?)'}
            onClick={() => setMenu(menu === 'keys' ? null : 'keys')}><Keyboard /></button>
          <button type="button" tabIndex={-1} aria-label={full ? tr('退出全屏') : tr('全屏')} title={(full ? tr('退出全屏') : tr('全屏')) + ' (F)'} onClick={fullscreen}>
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
    </div>
  </div>
}
