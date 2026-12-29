import { Clapperboard, Clock3, History, Play } from 'lucide-react'
import type { ReplayCase } from './cases'
import { embedded } from './config'
import { ShareLink } from './ShareLink'
import { watchPosition } from './player/watchPosition'
import { formatTime } from './player/format'

// Shared with the embedded player, so nothing here may bring in the home page.
export function CoverArt({ cover, small = false }: { cover: ReplayCase['cover']; small?: boolean }) {
  const asset = (name: string) => import.meta.env.BASE_URL + 'covers/' + name + '.webp'
  return (
    <div aria-hidden="true" className={'art art-' + cover}>
      {cover === 'drama' && !small && <img className="rain" src={asset('rain')} alt="" loading="lazy" />}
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
          loading="lazy"
          decoding="async"
        />
      )}
    </div>
  )
}

export function RecordingMark({ real }: { real: boolean }) {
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
        <h3>{item.name}</h3>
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
          {!embedded && <ShareLink key={item.id} item={item} />}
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
