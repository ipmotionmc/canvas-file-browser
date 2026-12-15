import { useState } from 'react'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  Clapperboard,
  Clock3,
  FileOutput,
  History,
  Play,
  Upload,
  type LucideIcon,
} from 'lucide-react'
import { CASES, type ReplayCase } from './cases'
import { Dialog } from './Dialog'
import { watchPosition } from './player/watchPosition'
import { formatTime } from './player/format'

export function Brand() {
  return (
    <a className="brand" href={import.meta.env.BASE_URL} aria-label="素材画布首页">
      <svg width="33" height="33" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
        <path d="M3 9q0-2 2-3l10-4q2-1 2 1v25L5 33q-2 1-2-1Z" fill="#38b798" />
        <path d="M11 7q0-2 2-2l18 4q2 .5 2 3v19q0 2-2 2l-18-4q-2-.5-2-3Z" fill="#106955" />
        <path d="m19 13 9 6.7-9 4.5Z" fill="white" stroke="white" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
      素材画布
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
  const choices = CASES.filter((c) => filter === '全部' || c.real === (filter === '真实录制'))
  const index = choices.indexOf(item)
  const step = (by: number) => select(choices[(index + by + choices.length) % choices.length])
  return (
    <div className="gallery">
      <header className="site-nav">
        <Brand />
        <span className="section-title">创作回放</span>
        <button className="guide-button" onClick={() => setGuide(true)}>
          <BookOpen size={17} />
          录制指南
        </button>
        <button className="primary" onClick={open}>
          <Upload size={16} />
          导入回放
        </button>
      </header>
      {film && item.filmFile && (
        <Dialog className="screening" title={item.name} onClose={() => setFilm(false)}>
          <video
            src={import.meta.env.BASE_URL + item.filmFile}
            poster={import.meta.env.BASE_URL + 'covers/' + item.cover + '.webp'}
            aria-label={item.name}
            controls
            autoPlay
            playsInline
          />
          <button
            className="cover-playback"
            onClick={() => {
              setFilm(false)
              play()
            }}
          >
            <History size={16} /> 回看创作过程
          </button>
        </Dialog>
      )}
      <main>
        <Cover item={item} play={play} resume={resume} watch={item.filmFile ? () => setFilm(true) : watch}>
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
        </Cover>
        <section aria-label="创作案例" className="showcase">
          <header>
            <h2>创作案例</h2>
            <div className="filters" role="group" aria-label="按来源筛选">
              {['全部', '真实录制', '示例'].map((f) => (
                <button
                  key={f}
                  aria-pressed={f === filter}
                  onClick={() => {
                    setFilter(f)
                    if (f !== '全部' && item.real !== (f === '真实录制'))
                      select(CASES.find((c) => c.real === (f === '真实录制'))!)
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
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
                  <i />
                  <RecordingMark real={c.real} />
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>
      {guide && <RecordingGuide close={() => setGuide(false)} open={open} />}
    </div>
  )
}
