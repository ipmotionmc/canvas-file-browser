import { useRef, useState } from 'react'
import {
  History,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RectangleVertical,
  RectangleHorizontal,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Timer,
} from 'lucide-react'
import { Select } from '../../../src/renderer/src/ui/Select'
import { formatTime } from './format'
import { TimelineHint } from './ChapterGuide'
import { playbackRates, type Controller } from './useReplayController'
import type { useReplayScreen } from './useReplayScreen'

export function Transport({ c, screen }: { c: Controller; screen: ReturnType<typeof useReplayScreen> }) {
  const { time, duration, chapters, chapter, playing, seek } = c
  const [hover, setHover] = useState<number | null>(null)
  const scrub = useRef<{ pointer: number; resume: boolean } | null>(null)
  const previous = chapters.findLast((m) => m.time < time - 1500)
  const next = chapters.find((m) => m.time > time + 1)
  const end = time >= duration
  const label = playing ? '暂停回放' : end ? '从头回放' : '播放回放'
  const fullscreen = screen.fullscreen ? '退出全屏' : '全屏回放'
  return (
    <footer className="transport">
      <div
        className="timeline-line"
        style={{ '--progress': (time / duration) * 100 + '%' } as React.CSSProperties}
      >
        <div className="rail">
          {chapters.map((m) => (
            <i key={m.id} style={{ left: (m.time / duration) * 100 + '%' }} />
          ))}
        </div>
        {hover !== null && <TimelineHint c={c} fraction={hover} />}
        <input
          type="range"
          aria-label="回放时间轴"
          min={0}
          max={duration}
          step="any"
          value={time}
          aria-valuetext={formatTime(time)}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || scrub.current) return
            e.currentTarget.setPointerCapture(e.pointerId)
            scrub.current = { pointer: e.pointerId, resume: playing }
            if (playing) c.pause()
          }}
          onLostPointerCapture={(e) => {
            const drag = scrub.current
            if (drag?.pointer !== e.pointerId) return
            scrub.current = null
            setHover(null)
            if (drag.resume) seek(Number(e.currentTarget.value), true)
          }}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setHover(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)))
          }}
          onPointerLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          onChange={(e) => seek(Number(e.target.value), !scrub.current && playing)}
          onKeyDown={(e) => {
            if (e.code === 'Space') {
              e.preventDefault()
              if (!e.repeat) c.play()
              return
            }
            if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
              e.preventDefault()
              seek(time + (e.key === 'ArrowRight' ? 2000 : -2000))
            }
          }}
        />
      </div>
      <div className="transport-controls">
        <button
          className="icon-button skip"
          aria-label="上一章节"
          disabled={time === 0}
          onClick={() => seek(previous?.time ?? 0)}
        >
          <SkipBack size={17} />
        </button>
        <button className="play-button" aria-label={label} title={label + '（空格）'} onClick={c.play}>
          {playing ? (
            <Pause size={17} fill="currentColor" />
          ) : end ? (
            <RotateCcw size={18} />
          ) : (
            <Play size={17} fill="currentColor" />
          )}
        </button>
        <button
          className="icon-button skip"
          aria-label="下一章节"
          disabled={!next}
          onClick={() => next && seek(next.time)}
        >
          <SkipForward size={17} />
        </button>
        <span className="timecode">
          {formatTime(time)} <span>/ {formatTime(duration)}</span>
        </span>
        {!!chapters.length && (
          <button
            className="chapters"
            onClick={() => c.openPanel('chapters')}
            aria-label="章节目录"
            title="章节目录"
          >
            <ListVideo size={17} />
            <span>{chapter?.title ?? '章节目录'}</span>
          </button>
        )}
        <div className="transport-right">
          <button
            title={
              '切换到' +
              (c.original ? '演示节奏' : '原始时间') +
              ' · 录制总时长 ' +
              formatTime(c.bundle.sourceDuration)
            }
            aria-label="按原始时间回放"
            aria-pressed={c.original}
            className="source-time"
            onClick={() => c.changeTiming(c.original ? 'edited' : 'original')}
          >
            <Timer size={15} />
            {c.original ? '原始时间' : '录制'} {formatTime(c.sourceTime)}
          </button>
          <button
            className="operation-toggle"
            title="过程记录"
            aria-label="过程记录"
            onClick={() => c.openPanel('events')}
          >
            <History size={16} />
            <span>过程记录</span>
          </button>
          <button title="演示节奏" aria-label="演示节奏" onClick={() => c.openPanel('pacing')}>
            <SlidersHorizontal size={16} />
          </button>
          <Select
            label="回放速度"
            value={c.speed}
            onChange={c.setSpeed}
            options={playbackRates.map((value) => ({ value, label: value + '×' }))}
          />
          {screen.phone && !screen.wide && (
            <button
              className="enter-landscape"
              title="横屏播放"
              aria-label="横屏播放"
              onClick={screen.landscape}
            >
              <RectangleHorizontal size={17} />
            </button>
          )}
          {screen.wide && (
            <button className="exit-landscape" title="退出横屏" onClick={screen.landscape}>
              <RectangleVertical size={15} />
              退出横屏
            </button>
          )}
          {screen.canFullscreen && (
            <button
              className="icon-button"
              title={fullscreen}
              aria-label={fullscreen}
              onClick={screen.toggle}
            >
              {screen.fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
          )}
        </div>
      </div>
    </footer>
  )
}
