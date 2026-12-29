import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  FileOutput,
  History,
  Play,
  RectangleHorizontal,
  RectangleVertical,
  Upload,
  type LucideIcon,
} from 'lucide-react'
import { CASES, shareOnly, type ReplayCase } from './cases'
import { playbackBase } from './config'
import { isPhoneScreen } from './PhoneViewport'
import { usePlaybackMedia } from './PlaybackMedia'
import { Dialog } from './Dialog'
import { Cover, CoverArt, RecordingMark } from './Cover'
import { Account } from './account'
import { SiteFooter, SiteHeader } from './site/Chrome'
import { Reel } from './site/Reel'
import { Abilities, Closing } from './site/Abilities'
import { FILM_COVER } from './site/film'
import './site/site.css'
import './site/home.css'

function RecordingGuide({ close, open }: { close: () => void; open: () => void }) {
  const steps: [LucideIcon, string, string][] = [
    [
      History,
      '在桌面端打开项目创作历史',
      '在项目里正常创作，桌面端默认自动记录。点击 Agent 输入框下方的历史图标，选择「项目创作历史」。',
    ],
    [
      FileOutput,
      '选择一段记录并导出',
      '查看对话、工具输出和素材，确认适合分享后，点击「导出」。大素材会和回放清单一起保存到新文件夹，小型回放仍为单个 JSON 文件。',
    ],
    [
      CirclePlay,
      '在这里打开回放包',
      '选择整个回放文件夹或单个 JSON 文件，即可查看对话、画布与文件历史。导入的内容只在本机读取。',
    ],
  ]
  return (
    <Dialog title="录制指南" onClose={close} className="guide">
      {steps.map(([Icon, title, text]) => (
        <section key={title}>
          <Icon size={20} />
          <div>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        </section>
      ))}
      <button
        className="primary"
        onClick={() => {
          close()
          open()
        }}
      >
        <Upload size={16} />
        导入回放
      </button>
    </Dialog>
  )
}

const works = CASES.filter((c) => !c.edition)

function EditionPicker({
  item,
  work,
  select,
}: {
  item: ReplayCase
  work: ReplayCase
  select: (c: ReplayCase) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const previous = CASES.filter((c) => c.edition?.of === work.id)
  useEffect(() => {
    if (!expanded) return
    const dismiss = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setExpanded(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [expanded])
  if (!previous.length) return null
  function close() {
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <div
      className="editions"
      ref={root}
      onKeyDown={(e) => {
        if (expanded && e.key === 'Escape') close()
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setExpanded(false)
      }}
    >
      <button
        ref={trigger}
        className="edition-trigger"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <History size={16} /> 历史版本 <ChevronDown size={14} />
      </button>
      {expanded && (
        <div className="edition-list" role="group" aria-label={work.name + '的版本'}>
          {[work, ...previous].map((version) => (
            <button
              key={version.id}
              aria-pressed={item === version}
              onClick={() => {
                select(version)
                close()
              }}
            >
              <div className="edition-art">
                <CoverArt cover={version.cover} small />
              </div>
              <span>
                <strong>{version.edition?.label ?? '最新版'}</strong>
                <small>
                  {!!version.turns && version.turns + ' 轮对话 · '}回放 {version.duration}
                </small>
              </span>
              {item === version && <Check size={17} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Screening({ item, play, close }: { item: ReplayCase; play: () => void; close: () => void }) {
  const [phone] = useState(isPhoneScreen)
  const [wide, setWide] = useState(phone)
  const [failed, setFailed] = useState(false)
  const source = usePlaybackMedia(playbackBase + item.filmFile, () => setFailed(true))
  return (
    <Dialog className={wide ? 'screening screening-wide' : 'screening'} title={item.name} onClose={close}>
      {failed ? (
        <button className="film-retry" onClick={() => setFailed(false)}>
          成片加载失败，点击重试
        </button>
      ) : (
        <video
          {...source}
          poster={import.meta.env.BASE_URL + 'covers/' + item.cover + '.webp'}
          aria-label={item.name}
          controls
          autoPlay
          playsInline
        />
      )}
      <div className="film-actions">
        <button
          className="cover-playback"
          onClick={() => {
            close()
            play()
          }}
        >
          <History size={16} /> 回看创作过程
        </button>
        {phone && (
          <button
            className="icon-button"
            aria-label={wide ? '退出横屏' : '横屏播放'}
            onClick={() => setWide(!wide)}
          >
            {wide ? <RectangleVertical size={16} /> : <RectangleHorizontal size={16} />}
          </button>
        )}
      </div>
    </Dialog>
  )
}

type Props = {
  item: ReplayCase
  /** Open at the chosen work: a shared case link, or coming back from the player. */
  atWork: boolean
  resume: (at: number) => void
  select: (item: ReplayCase) => void
  play: (item?: ReplayCase) => void
  watch: () => void
  open: () => void
}
/** The home page: the product, then the recorded works with their player. */
export function Gallery({ item, atWork, select, play, resume, watch, open }: Props) {
  const [guide, setGuide] = useState(false)
  const [film, setFilm] = useState<ReplayCase>()
  const [filter, setFilter] = useState('全部')
  const work = works.find((c) => c.id === item.edition?.of) ?? item
  const choices = works.filter((c) => filter === '全部' || c.real === (filter === '真实录制'))
  const index = choices.indexOf(work)
  const step = (by: number) => select(choices[(index + by + choices.length) % choices.length])
  // The project the page walks through, where this build publishes its replay.
  const told = CASES.find((c) => c.cover === FILM_COVER)
  useLayoutEffect(() => {
    if (!atWork) return
    const show = () => document.getElementById('experience')?.scrollIntoView({ block: 'start', behavior: 'instant' })
    // A reload restores the old position after load, unless told not to.
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    show()
    const frame = requestAnimationFrame(show)
    return () => {
      cancelAnimationFrame(frame)
      history.scrollRestoration = previous
    }
  }, [atWork])
  return (
    <div className="home">
      <SiteHeader root="./"><Account /></SiteHeader>
      {film?.filmFile && <Screening item={film} play={() => play(film)} close={() => setFilm(undefined)} />}
      <main>
        <Reel watch={told?.filmFile ? () => setFilm(told) : undefined} replay={told && (() => play(told))} />
        <Abilities />
        <section className="gallery" id="works" data-share={shareOnly}>
          <header className="works-head">
            <h2>每部片子，<br />都能从头看它怎么做出来</h2>
            <p>这些项目都留着创作过程。回放时可以随时暂停，翻看当时的对话、文件和每一次修改。</p>
            {!shareOnly && (
              <div className="works-tools">
                <button className="guide-button" onClick={() => setGuide(true)}>
                  <BookOpen size={17} />
                  录制指南
                </button>
                <button className="cta small line" onClick={open}>
                  <Upload size={16} />
                  导入回放
                </button>
              </div>
            )}
          </header>
          <Cover item={item} play={() => play()} resume={resume} watch={item.filmFile ? () => setFilm(item) : watch}>
            <EditionPicker key={work.id} work={work} item={item} select={select} />
            {choices.length > 1 && (
              <div className="cover-nav">
                <button aria-label="上一个案例" onClick={() => step(-1)}>
                  <ChevronLeft size={19} />
                </button>
                <button aria-label="下一个案例" onClick={() => step(1)}>
                  <ChevronRight size={19} />
                </button>
              </div>
            )}
          </Cover>
          {works.length > 1 && (
            <section aria-label="创作案例" className="showcase">
              {!shareOnly && (
                <div className="filters" role="group" aria-label="按来源筛选">
                  {['全部', '真实录制', '示例'].map((f) => (
                    <button
                      key={f}
                      aria-pressed={f === filter}
                      onClick={() => {
                        setFilter(f)
                        if (f !== '全部' && item.real !== (f === '真实录制'))
                          select(works.find((c) => c.real === (f === '真实录制'))!)
                      }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
              <div className="case-grid">
                {choices.map((c) => (
                  <button
                    className="case"
                    key={c.id}
                    aria-pressed={c === item}
                    onClick={() => {
                      if (c === item) play()
                      else {
                        select(c)
                        const cover = document.getElementById('experience')
                        if (cover && cover.getBoundingClientRect().top < 0) cover.scrollIntoView({ block: 'start', behavior: 'instant' })
                      }
                    }}
                  >
                    <div className="case-art">
                      <CoverArt cover={c.cover} small />
                      <time>{c.duration}</time>
                      <span className="case-play">
                        <Play size={15} fill="currentColor" />
                      </span>
                    </div>
                    <strong>{c.name}</strong>
                    <span className="case-meta">
                      {c.category}
                      {!shareOnly && (
                        <>
                          <i />
                          <RecordingMark real={c.real} />
                        </>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </section>
        <Closing />
      </main>
      <SiteFooter root="./" />
      {guide && <RecordingGuide close={() => setGuide(false)} open={open} />}
    </div>
  )
}
