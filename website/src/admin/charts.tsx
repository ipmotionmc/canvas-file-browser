import { useLayoutEffect, useRef, useState } from 'react'
import { axisTop, full, type UsageDay } from './stats'

/** One number a day as columns, and what lies behind it under the pointer. */
export function DayBars({ days, value, label, tip }: { days: UsageDay[]; value: (day: UsageDay) => number; label: string; tip: (day: UsageDay) => [string, number][] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(560), [hover, setHover] = useState<number | null>(null)
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([entry]) => setWidth(Math.max(220, entry.contentRect.width)))
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  const height = 220, left = 40, top = 10, plot = height - top - 26, band = (width - left - 4) / days.length, bar = Math.min(24, Math.max(3, band - 2))
  const most = axisTop(Math.max(...days.map(value))), y = (n: number) => top + plot - n / most * plot
  const every = Math.ceil(days.length / Math.max(1, Math.floor((width - left) / 60))), at = hover === null ? null : days[hover]
  return <div className="ad-chart" ref={box} onMouseLeave={() => setHover(null)}>
    <svg width={width} height={height} role="img" aria-label={label}>
      {[0, 1, 2, 3, 4].map(step => {
        const n = most / 4 * step
        return <g key={step}><line x1={left} x2={width - 4} y1={y(n)} y2={y(n)} /><text x={left - 8} y={y(n) + 4} textAnchor="end">{full(n)}</text></g>
      })}
      {days.map((day, i) => {
        const n = value(day), x = left + i * band + (band - bar) / 2, high = plot + top - y(n), round = Math.min(4, bar / 2, high)
        return <g key={day.day}>
          {n > 0 && <path data-dim={hover !== null && hover !== i || undefined}
            d={`M${x},${top + plot}V${y(n) + round}q0,${-round} ${round},${-round}h${bar - 2 * round}q${round},0 ${round},${round}V${top + plot}Z`} />}
          {i % every === 0 && <text x={x + bar / 2} y={height - 6} textAnchor="middle">{day.day.slice(5).replace('-', '/')}</text>}
          <rect x={left + i * band} y={top} width={band} height={plot} onMouseEnter={() => setHover(i)} />
        </g>
      })}
    </svg>
    {at && <div className="ad-tip" style={{ left: Math.min(Math.max(left + hover! * band + band / 2, 70), width - 70), top: y(value(at)) }}>
      <small>{at.day}</small>{tip(at).map(([name, n]) => <span key={name}>{name}<b>{full(n)}</b></span>)}
    </div>}
  </div>
}

/** The ten biggest of a list, each with its number. */
export function Bars({ rows, empty }: { rows: { name: string; n: number }[]; empty: string }) {
  if (!rows.length) return <p className="ad-empty">{empty}</p>
  const most = Math.max(...rows.map(row => row.n))
  return <ul className="ad-bars">{rows.slice(0, 10).map(row => <li key={row.name}>
    <span title={row.name}>{row.name}</span><i><i style={{ width: row.n / most * 100 + '%' }} /></i><b>{full(row.n)}</b>
  </li>)}</ul>
}
