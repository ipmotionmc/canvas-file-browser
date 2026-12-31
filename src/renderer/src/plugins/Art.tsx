import type { ReactNode } from 'react'
import type { PluginInfo } from '@core/plugins'
import { PluginIcon, useLook } from './look'

/** What our own plugins show, as a sketch. */
const box = (x: number, y: number, w: number, h: number, c: string, r = 4) => <rect key={[x, y, w].join()} x={x} y={y} width={w} height={h} rx={r} className={c} />
const drawings: Record<string, ReactNode> = {
  cut: <>{box(24, 24, 74, 20, 'x3')}{box(101, 24, 52, 20, 'x2')}{box(156, 24, 80, 20, 'x3')}{box(60, 49, 60, 12, 'x1')}{box(160, 49, 38, 12, 'x1')}{box(24, 66, 212, 14, 'x0')}
    {[...'3586472953846275394685'].map((n, i) => box(29 + i * 9.4, 73 - +n / 1.7, 3, +n * 1.18, 'x2', 1.5))}<path d="M128 14v76" className="line" /><path d="M123 12h10v5l-5 5-5-5z" className="x4" /></>,
  table: <>{box(24, 16, 212, 76, 'paper', 7)}<path d="M24 23a7 7 0 0 1 7-7h198a7 7 0 0 1 7 7v12H24z" className="x1" />{[0, 1, 2].map((r) => <g key={r}>{box(34, 42 + r * 17, 10, 6, 'x2', 3)}{box(56, 40 + r * 17, 22, 11, 'x3', 3)}{box(90, 42 + r * 17, 52 - r * 9, 6, 'x1', 3)}{box(158, 40 + r * 17, 28, 11, r === 1 ? 'x1' : 'x2', 5.5)}{box(200, 42 + r * 17, 24, 6, 'x1', 3)}</g>)}</>,
  subtitles: <>{box(44, 14, 172, 80, 'x3', 8)}<path d="M44 74c26-22 46-26 70-10s44 6 102-22v44a8 8 0 0 1-8 8H52a8 8 0 0 1-8-8z" className="x4" />{box(84, 66, 92, 8, 'words', 4)}{box(100, 79, 60, 6, 'words soft', 3)}</>,
  webpage: <>{box(30, 14, 162, 80, 'paper', 7)}<path d="M30 21a7 7 0 0 1 7-7h148a7 7 0 0 1 7 7v5H30z" className="x1" />{[0, 1, 2].map((i) => <circle key={i} cx={39 + i * 7} cy={20} r={2} className="x3" />)}{box(40, 34, 142, 26, 'x2')}{[0, 1, 2].map((i) => box(40 + i * 49, 66, 44, 20, 'x1'))}{box(186, 32, 40, 66, 'x4', 7)}{box(189, 36, 34, 58, 'paper', 5)}{box(193, 41, 26, 20, 'x2', 3)}{box(193, 65, 26, 5, 'x1', 2)}{box(193, 74, 18, 5, 'x1', 2)}</>,
}
/** Before one of ours is here. */
export const Drawing = ({ id }: { id: string }) => drawings[id] ? <svg viewBox="0 0 260 108">{drawings[id]}</svg> : null

/** The picture a plugin brings, or a sketch of what it shows. Decoration only. */
export function Art({ plugin }: { plugin: PluginInfo }) {
  const own = useLook(plugin, 'cover')
  return <div className="plugin-art" aria-hidden>{own ? <img src={own.url} alt="" draggable={false} /> : plugin.scope === 'builtin' && drawings[plugin.id] ? <Drawing id={plugin.id} /> : <PluginIcon plugin={plugin} />}</div>
}
