import { useEffect, useState } from 'react'
import { ArrowLeft, Download, X } from 'lucide-react'
import { summarizeUsage, tokenText, tokens, usageCsv, dayOf, type UsageGroup, type UsageRange } from '@core/usage'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { native } from '../sources/runtime'
import { Accounts, Missing, type OpenSettings } from './UsageEntry'
import { connected, loadAccounts, loadGeneration, loadUsage, showUsage, sourceNames, useNow, useUsage, withoutLimits } from './store'
import './usage.css'

type Metric = 'tokens' | 'made'
const seriesOf = { tokens: ['codex', 'claude'], made: ['video', 'image', 'audio'] } as const
const names = { ...sourceNames, video: '视频', image: '图片', audio: '音频' } as const

/** A round number with a round half, so both grid lines can be labelled. */
function axisTop(peak: number) {
  for (let unit = 1; ; unit *= 10) for (const n of [2, 4, 6, 8, 10]) if (n * unit >= peak) return n * unit
}

export function UsagePage({ settings }: { settings: OpenSettings }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow()
  const { report, accounts, asked, generation } = useUsage()
  const [range, setRange] = useState<UsageRange>('month'), [group, setGroup] = useState<UsageGroup>('project'), [metric, setMetric] = useState<Metric>('tokens')
  const [at, point] = useState<string | null>(null)
  useEffect(() => { void loadUsage(); void loadAccounts(); void loadGeneration() }, [])
  const sum = summarizeUsage(report ?? { rows: [], made: [], context: {} }, range, group, now)
  const series = seriesOf[metric], show = (n: number) => metric === 'tokens' ? tokenText(n, locale) : String(n)
  const whole = (d: (typeof sum.days)[number]) => series.reduce((n, s) => n + d[s], 0)
  const top = axisTop(Math.max(...sum.days.map(whole))), made = sum.byKind.image + sum.byKind.video + sum.byKind.audio, used = tokens(sum.total)
  const lines = [...sum.lines].sort((a, b) => b[metric] - a[metric] || b.tokens - a.tokens || b.made - a.made), all = metric === 'tokens' ? used : made
  const date = (day: string) => new Date(day + 'T12:00').toLocaleDateString(locale, { month: 'short', day: 'numeric' }), every = Math.max(1, Math.ceil(sum.days.length / 8))
  const pointed = sum.days.find((d) => d.day === at)
  const save = () => {
    const url = URL.createObjectURL(new Blob([usageCsv(report!, range, now)], { type: 'text/csv' })), link = document.createElement('a')
    link.href = url; link.download = tr('用量') + ' ' + dayOf(now) + '.csv'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  const choice = <T extends string>(label: string, value: T, set: (v: T) => void, options: [T, string][], style = 'usage-choice') =>
    <div role="group" aria-label={tr(label)} className={style}>{options.map(([id, text]) => <button key={id} aria-pressed={id === value} onClick={() => set(id)}>{tr(text)}</button>)}</div>
  return <section className="skill-page usage-page" aria-label={tr('用量')}>
    <header><button onClick={() => showUsage(false)}><ArrowLeft />{tr('返回工作区')}</button><span>{tr('用量')}</span><button aria-label={tr('关闭')} onClick={() => showUsage(false)}><X /></button></header>
    <main>
      <div className="usage-head">
        <h1>{tr('用量')}</h1>
        {choice('时间范围', range, setRange, [['today', '今天'], ['week', '近 7 天'], ['month', '本月']])}
        <button className="usage-save" disabled={!used && !made} onClick={save}><Download />{tr('导出 CSV')}</button>
      </div>
      <div className="usage-totals">
        <div><span>{tr('在这里用掉的 Token')}</span><strong>{tokenText(used, locale)}</strong>
          <small>{used ? [...(['codex', 'claude'] as const).filter((s) => sum.bySource[s]).map((s) => names[s] + ' ' + tokenText(sum.bySource[s]!, locale)), tr('其中缓存') + ' ' + Math.round(sum.total.cached / used * 100) + '%'].join(' · ') : tr('和 Agent 对话后，这里会显示用量')}</small></div>
        <div><span>{tr('图片视频生成')}</span><strong>{made}</strong>
          {!made && !generation ? <Missing text="还没有配置生成服务" action={native ? '去配置' : undefined} go={() => settings('media')} />
            : <small>{(['image', 'video', 'audio'] as const).map((k) => tr(names[k]) + ' ' + sum.byKind[k]).join(' · ')}</small>}</div>
        <div className="usage-accounts"><span>{tr('订阅账号还剩')}<small>{tr('含在别处的使用')}</small></span>
          <Accounts accounts={accounts} now={now} />
          {!connected(accounts) && <Missing text={withoutLimits(accounts, asked)} action={asked ? '去连接' : undefined} go={() => settings('agent')} />}</div>
      </div>
      <div className="usage-chart-head">
        {choice('图表内容', metric, setMetric, [['tokens', 'Token'], ['made', '生成次数']])}
        <div className="usage-legend">{series.map((s) => <span key={s}><i data-series={s} />{tr(names[s])}</span>)}</div>
        <output>{pointed && [date(pointed.day), ...series.map((s) => tr(names[s]) + ' ' + show(pointed[s]))].join('　')}</output>
      </div>
      <div className="usage-chart">
        <div className="usage-axis" aria-hidden><span>{show(top)}</span><span>{show(top / 2)}</span><span>0</span></div>
        <div className="usage-bars" onPointerLeave={() => point(null)}>{sum.days.map((d) => <button key={d.day} aria-label={[date(d.day), ...series.map((s) => tr(names[s]) + ' ' + show(d[s]))].join(' ')} data-on={at === d.day || undefined}
          onPointerEnter={() => point(d.day)} onFocus={() => point(d.day)} onBlur={() => point(null)}>
          {[...series].reverse().map((s) => d[s] > 0 && <i key={s} data-series={s} style={{ height: `max(2px, ${d[s] / top * 100}%)` }} />)}
        </button>)}</div>
        <div className="usage-days" aria-hidden>{sum.days.map((d, i) => <span key={d.day}>{(sum.days.length - 1 - i) % every === 0 ? date(d.day) : ''}</span>)}</div>
      </div>
      {choice('分组方式', group, setGroup, [['project', '按项目'], ['model', '按模型'], ['session', '按会话']], 'usage-tabs')}
      <div className="usage-table"><table>
        <thead><tr><th scope="col">{tr('名称')}</th><th scope="col">Token</th><th scope="col">{tr('生成次数')}</th><th scope="col">{tr(metric === 'tokens' ? '占 Token' : '占生成次数')}</th></tr></thead>
        <tbody>{lines.map((l) => {
          const share = all ? Math.round(l[metric] / all * 100) : 0
          return <tr key={l.key}><th scope="row" title={group === 'project' ? l.key : l.name}><span>{group === 'session' ? tr(l.name) : l.name}</span>{l.note && <> <small>{l.note in names ? tr(names[l.note as keyof typeof names]) : l.note}</small></>}</th>
            <td>{l.tokens ? tokenText(l.tokens, locale) : '–'}</td><td>{l.made || '–'}</td><td><div><i><b style={{ width: share + '%' }} /></i>{share}%</div></td></tr>
        })}</tbody>
      </table>{!lines.length && <p>{tr('这段时间还没有用量')}</p>}</div>
      <p className="usage-note">{tr('只统计在这里发起的对话和生成，从启用统计时开始，记录保存在本机。')}</p>
    </main>
  </section>
}
