import { useEffect, useRef, useState } from 'react'
import logo from '../../src/brand/logo-cn.svg'
import { PRODUCT_NAME } from '@core/brand'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  Clapperboard,
  Download,
  Clock3,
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
import { ShareLink } from './ShareLink'
import { watchPosition } from './player/watchPosition'
import { formatTime } from './player/format'
import { Account } from './account'

export function Brand() {
  return (
    <a className="brand" href={import.meta.env.BASE_URL} aria-label={PRODUCT_NAME + '首页'}>
      <img width="105" height="33" src={logo} alt={PRODUCT_NAME} />
    </a>
  )
}

function CoverArt({ cover, small = false }: { cover: ReplayCase['cover']; small?: boolean }) {
  const asset = (name: string) => import.meta.env.BASE_URL + 'covers/' + name + '.webp'
  return (
    <div aria-hidden="true" className={'art art-' + cover}>
      {cover === 'drama' && !small && <img className="rain" src={asset('rain')} alt="" />}
      {cover === 'code' ? (
        <div className="code-art">
          <b>
            &lt;<i>main</i>&gt;
          </b>
          <b>
            {' '}
            &lt;<i>section</i> <em>class</em>=<span>"gallery"</span>&gt;
          </b>
          <b>
            {' '}
            &lt;<i>h1</i>&gt;Portfolio&lt;/<i>h1</i>&gt;
          </b>
          <b>
            {' '}
            &lt;<i>img</i> <em>src</em>=<span>"coast.png"</span> /&gt;
          </b>
          <b>
            {' '}
            &lt;/<i>section</i>&gt;
          </b>
          <b>
            &lt;/<i>main</i>&gt;
          </b>
        </div>
      ) : (
        <img
          className="still"
          src={asset(small && cover === 'drama' ? 'cafe' : small && cover === 'lighthouse' ? 'sail' : cover)}
          alt=""
          fetchPriority={small ? 'low' : 'high'}
        />
      )}
    </div>
  )
}

function RecordingMark({ real }: { real: boolean }) {
  return (
    <span className="recording-mark">
      {real && <i />}
      {real ? '真实录制' : '示例回放'}
    </span>
  )
}

export function Cover({
  item,
  play,
  resume,
  watch,
  children,
}: {
  item: ReplayCase
  play: () => void
  resume?: (at: number) => void
  watch?: () => void
  children?: React.ReactNode
}) {
  const saved = resume && watchPosition(item)
  return (
    <section className="cover" id="experience" aria-label="项目封面">
      <CoverArt key={item.id} cover={item.cover} />
      <div className="cover-copy" aria-live="polite">
        <div className="cover-meta">
          <RecordingMark real={item.real} />
          <span>{item.category}</span>
          <span>
            <Clock3 size={15} />
            {item.filmFile && '回放 '}
            {item.duration}
          </span>
        </div>
        <h1>{item.name}</h1>
        <p>{item.description}</p>
        <div className="cover-actions">
          <button className="cover-play" onClick={play}>
            <Play size={17} fill="currentColor" />
            播放创作过程
          </button>
          {item.film && watch && (
            <button className="cover-film" onClick={watch}>
              <Clapperboard size={18} />
              观看成片
            </button>
          )}
        </div>
        {saved !== undefined && resume && (
          <button className="cover-resume" onClick={() => resume(saved)}>
            <History size={15} /> 从 <time>{formatTime(saved)}</time> 继续观看
          </button>
        )}
      </div>
      {children}
    </section>
  )
}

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
  resume: (at: number) => void
  select: (item: ReplayCase) => void
  play: () => void
  watch: () => void
  open: () => void
}
export function Gallery({ item, select, play, resume, watch, open }: Props) {
  const [guide, setGuide] = useState(false)
  const [film, setFilm] = useState(false)
  const [filter, setFilter] = useState('全部')
  const work = works.find((c) => c.id === item.edition?.of) ?? item
  const choices = works.filter((c) => filter === '全部' || c.real === (filter === '真实录制'))
  const index = choices.indexOf(work)
  const step = (by: number) => select(choices[(index + by + choices.length) % choices.length])
  return (
    <div className="gallery" data-share={shareOnly}>
      <header className="site-nav">
        <Brand />
        <span className="section-title">创作回放</span>
        {shareOnly ? (
          <>
            <ShareLink key={item.id} item={item} />
            <a className="desktop-download" href="./download/"><Download size={16} />下载客户端</a>
            <Account />
          </>
        ) : (
          <>
            <button className="guide-button" onClick={() => setGuide(true)}>
              <BookOpen size={17} />
              录制指南
            </button>
            <button className="primary" onClick={open}>
              <Upload size={16} />
              导入回放
            </button>
            <Account />
          </>
        )}
      </header>
      {film && item.filmFile && <Screening item={item} play={play} close={() => setFilm(false)} />}
      <main>
        <Cover item={item} play={play} resume={resume} watch={item.filmFile ? () => setFilm(true) : watch}>
          <EditionPicker key={work.id} work={work} item={item} select={select} />
          {choices.length > 1 && (
            <div className="cover-nav">
              <span>
                {String(index + 1).padStart(2, '0')} <i /> {String(choices.length).padStart(2, '0')}
              </span>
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
            <header>
              <h2>创作案例</h2>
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
            </header>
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
                      if (window.scrollY > 60) window.scrollTo({ top: 0, behavior: 'instant' })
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
      </main>
      {guide && <RecordingGuide close={() => setGuide(false)} open={open} />}
    </div>
  )
}
