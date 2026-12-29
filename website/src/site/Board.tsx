import { memo, type CSSProperties, type ReactNode } from 'react'
import { FileText, Play, Table2 } from 'lucide-react'
import { art, film, place, script, shots, table, type Rect } from './film'

const at = (r: Rect, order: number) =>
  ({ left: r.x, top: r.y, width: r.w, height: r.h, '--from': 80 - r.x + 'px', '--turn': (order % 2 ? 5 : -4) + 'deg', animationDelay: 0.12 + order * 0.07 + 's' }) as CSSProperties

function Folder({ id, name, count, tone, order, children }: { id: 'art' | 'shots' | 'film'; name: string; count: number; tone: string; order: number; children: ReactNode }) {
  return (
    <div className="b-group b-folder" data-id={id} style={at(place[id], order)}>
      <div className="b-label"><i style={{ background: tone }} />{name}<span>{count} 项</span></div>
      {children}
    </div>
  )
}

function Clip({ src, poster, step, name }: { src: string; poster: string; step: string; name: string }) {
  return <video data-step={step} src={src} poster={poster} muted loop playsInline preload="none" aria-label={name} />
}

/** The project's files on one canvas. Decorative for screen readers: the steps beside it say what happens. */
export const Board = memo(function Board() {
  return (
    <>
      <div className="b-group b-card b-script" data-id="script" style={at(place.script, 0)}>
        <div className="b-name"><FileText size={20} />剧本.md</div>
        <h4>一　港口　黎明前</h4>
        {script.map(([who, line]) => who ? <p className="says" key={line}><b>{who}</b>{line}</p> : <p key={line}>{line}</p>)}
      </div>
      <Folder id="art" name="美术" count={3} tone="#8a6cb0" order={1}>
        {art.map((a) => (
          <figure key={a.name} style={{ left: a.x, top: a.y, width: a.w }}>
            <img src={a.src} width={a.w} height={Math.round(a.w * 0.558)} alt="" />
            <figcaption>{a.name}</figcaption>
          </figure>
        ))}
      </Folder>
      <div className="b-group b-card b-table" data-id="table" style={at(place.table, 2)}>
        <div className="b-name"><Table2 size={20} />分镜.csv</div>
        <table>
          <thead><tr><th>镜号</th><th>镜名</th><th>拍摄秒</th><th>表演与机位</th></tr></thead>
          <tbody>{table.map((row) => <tr key={row[0]}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <Folder id="shots" name="镜头" count={shots.length} tone="#c08a3e" order={3}>
        <div className="b-shots">
          {shots.map((s) => (
            <figure key={s.name}>
              {s.clip ? <Clip src={s.clip} poster={s.src} step="shots" name={s.name} /> : <img src={s.src} width="400" height="225" alt="" loading="lazy" />}
              {!s.clip && <span className="b-play"><Play size={16} fill="currentColor" /></span>}
              <figcaption>{s.name}</figcaption>
            </figure>
          ))}
        </div>
      </Folder>
      <Folder id="film" name="成片" count={1} tone="#4f78b5" order={4}>
        <figure style={{ left: 40, top: 40, width: 1000 }}>
          <Clip src={film.clip} poster={film.src} step="film" name={film.name} />
          <figcaption>{film.name}</figcaption>
        </figure>
      </Folder>
    </>
  )
})
