import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { band, moon, ridge, type Point } from './ridge'
import { seriesNames, type Day, type Series } from './store'

const W = 1000, H = 200, TOP = 12

/** Every day's use as a range of hills, one colour behind the other. The height is the day's sum. */
export function Hills({ days, series, small = false }: { days: Day[]; series: readonly Series[]; small?: boolean }) {
  const id = useId(), top = Math.max(1, ...days.map((d) => sum(d, series)))
  const at = (i: number) => days.length > 1 ? i / (days.length - 1) * W : W / 2
  const line = (count: number): Point[] => days.map((d, i) => [at(i), H - sum(d, series.slice(0, count)) / top * (H - TOP)])
  const between = (a: Point[], b: Point[], share: number): Point[] => a.map(([x, y], i) => [x, b[i][1] + (y - b[i][1]) * share])
  return <svg className="hills" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
    <defs>{series.map((s) => <linearGradient key={s} id={id + s} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
      <stop offset="0" stopColor={`var(--use-${s})`} /><stop offset=".5" stopColor={`var(--use-${s})`} stopOpacity=".78" /><stop offset="1" stopColor={`var(--use-${s})`} stopOpacity=".16" />
    </linearGradient>)}</defs>
    {series.map((s, i) => ({ s, lower: line(i), upper: line(i + 1) })).reverse().map(({ s, lower, upper }) => days.some((d) => d[s]) && <g key={s}>
      <path d={band(upper, lower)} fill={`url(#${id + s})`} />
      {!small && [.72, .46, .22].map((share) => <path key={share} className="hill-fold" d={ridge(between(upper, lower, share))} />)}
      <path className="hill-edge" d={ridge(upper)} />
    </g>)}
  </svg>
}
const sum = (d: Day, series: readonly Series[]) => series.reduce((n, s) => n + d[s], 0)

/** The hills with their days: pointing at one tells its numbers, choosing it shows what it was used for. */
export function Landscape({ days, series, show, picked, pick }: { days: Day[]; series: readonly Series[]; show: (n: number) => string; picked: string | null; pick: (day: string | null) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), [at, point] = useState<string | null>(null), row = useRef<HTMLDivElement>(null)
  const date = (day: string, long = false) => new Date(day + 'T12:00').toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(long && { weekday: 'short' }) })
  const last = days.length - 1, left = (i: number) => i / last * 100, top = Math.max(1, ...days.map((d) => sum(d, series)))
  const peak = days.reduce((best, d, i) => sum(d, series) > sum(days[best], series) ? i : best, 0), any = sum(days[peak], series) > 0
  const shown = days.findIndex((d) => d.day === (at ?? picked)), day = days[shown]
  const every = Math.max(1, Math.ceil(last / 6)), side = (i: number) => i < last * .12 ? 'start' : i > last * .88 ? 'end' : undefined
  const height = (n: number) => n / top * (1 - TOP / H) * 100
  const move = (e: KeyboardEvent) => {
    const next = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!next) return
    e.preventDefault()
    row.current?.querySelectorAll('button')[Math.max(0, Math.min(last, (shown < 0 ? last : shown) + next))]?.focus()
  }
  return <div className="landscape">
    <div className="landscape-view">
      <Hills key={series.join() + days.length} days={days} series={series} />
      {any && shown !== peak && <span className="landscape-peak" data-side={side(peak)} style={{ left: left(peak) + '%', bottom: height(top) + '%' }}>{tr('最高')} {show(top)}</span>}
      {any && day && <div className="landscape-mark" aria-hidden style={{ left: left(shown) + '%' }}>
        {series.map((s, i) => day[s] > 0 && <i key={s} data-series={s} style={{ bottom: height(sum(day, series.slice(0, i + 1))) + '%' }} />)}
        <div className="landscape-tip" data-side={side(shown)}>
          <strong>{show(sum(day, series))}</strong><span>{date(day.day, true)}</span>
          {sum(day, series) > 0 && series.map((s) => <p key={s}><i data-series={s} />{tr(seriesNames[s])}<b>{show(day[s])}</b></p>)}
        </div>
      </div>}
      <div ref={row} className="landscape-days" role="group" aria-label={tr('每天的用量')} onPointerLeave={() => point(null)} onKeyDown={move}>
        {days.map((d, i) => <button key={d.day} tabIndex={i === (shown < 0 ? last : shown) ? 0 : -1} aria-pressed={picked === d.day} style={{ left: `calc(${left(i)}% - ${50 / last}%)`, width: 100 / last + '%' }}
          aria-label={[date(d.day), ...series.map((s) => tr(seriesNames[s]) + ' ' + show(d[s]))].join(' ')}
          onPointerEnter={() => point(d.day)} onFocus={() => point(d.day)} onBlur={() => point(null)} onClick={() => pick(picked === d.day ? null : d.day)} />)}
      </div>
    </div>
    <div className="landscape-dates" aria-hidden>{days.map((d, i) => (last - i) % every === 0 && <span key={d.day} data-side={i === 0 ? 'start' : i === last ? 'end' : undefined} style={{ left: left(i) + '%' }}>{date(d.day)}</span>)}</div>
  </div>
}

/** How much is left, as the moon: full at first, waning as it is used. */
export function Moon({ left, label }: { left: number; label: string }) {
  const id = useId()
  return <svg className="usage-moon" viewBox="-72 -72 144 144" role="img" aria-label={label}>
    <defs><radialGradient id={id}><stop offset=".62" stopColor="var(--moon-glow)" /><stop offset="1" stopColor="var(--moon-glow)" stopOpacity="0" /></radialGradient></defs>
    <circle r="72" fill={`url(#${id})`} /><circle r="50" className="moon-dark" /><path d={moon(left / 100)} className="moon-lit" />
  </svg>
}
