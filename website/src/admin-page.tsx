import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/brand/favicon'
import { Account } from './account'
import { ACCOUNT_PAGE, ApiError, call } from './account-api'
import { Bars, DayBars } from './admin/charts'
import { by, full, generations, percent, sum, time, word, type UsageStats } from './admin/stats'
import { Works } from './admin/Works'
import { SiteHeader } from './site/Chrome'
import './site/site.css'
import './styles/account.css'
import './styles/admin.css'

const ranges = [7, 30, 90]

function Page() {
  const [part, setPart] = useState<'stats' | 'works'>(location.hash === '#works' ? 'works' : 'stats')
  const choose = (next: typeof part) => { setPart(next); history.replaceState(null, '', next === 'works' ? '#works' : location.pathname) }
  return <div className="ad-page">
    <SiteHeader root="../"><Account /></SiteHeader>
    <main>
      <div className="ad-range ad-tabs" role="group" aria-label="后台">
        <button aria-pressed={part === 'stats'} onClick={() => choose('stats')}>使用统计</button>
        <button aria-pressed={part === 'works'} onClick={() => choose('works')}>作品分享</button>
      </div>
      {part === 'works' ? <Shared /> : <Usage />}
    </main>
  </div>
}

function Shared() {
  const [error, setError] = useState<ApiError>()
  return <>
    <div className="ad-head"><div><h1>作品分享</h1><p>用户发布成链接的作品和占用的空间。下载流量在七牛控制台看。</p></div></div>
    {error ? <Closed error={error} /> : <Works failed={setError} />}
  </>
}

function Usage() {
  const [days, setDays] = useState(30), [stats, setStats] = useState<UsageStats>(), [error, setError] = useState<ApiError>()
  useEffect(() => {
    let current = true
    call<UsageStats>('/admin/stats?days=' + days).then(next => { if (current) { setStats(next); setError(undefined) } }, (reason: ApiError) => { if (current) setError(reason) })
    return () => { current = false }
  }, [days])
  return <>
      <div className="ad-head">
        <div><h1>使用统计</h1><p>客户端匿名上报的次数，不和用户账号关联。</p></div>
        {stats && <div className="ad-range" role="group" aria-label="时间范围">{ranges.map(n => <button key={n} aria-pressed={n === days} onClick={() => setDays(n)}>近 {n} 天</button>)}</div>}
      </div>
      {error ? <Closed error={error} /> : stats ? <Stats stats={stats} /> : <p className="ad-empty" aria-busy="true">正在读取…</p>}
  </>
}

function Closed({ error }: { error: ApiError }) {
  return <section className="ad-card ad-closed"><p role="alert">{error.message}</p>
    {error.status === 401 && <a className="cta small" href={ACCOUNT_PAGE + '?mode=login'}>去登录</a>}</section>
}
const Figure = ({ label, value, children }: { label: string; value: string; children: ReactNode }) =>
  <section className="ad-card"><h2>{label}</h2><strong>{value}</strong><p>{children}</p></section>
const Card = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) =>
  <section className="ad-card"><h2>{title}</h2>{note && <small>{note}</small>}{children}</section>

function Stats({ stats }: { stats: UsageStats }) {
  const { days, rows } = stats, today = days[days.length - 1], range = `近 ${days.length} 天`
  const of = (name: string) => rows.filter(row => row.name === name), models = generations(rows), downloads = of('download')
  return <>
    <div className="ad-grid four">
      <Figure label="今天在用的安装" value={full(today.used)}>近 7 天 <b>{full(stats.used_7d)}</b> · 近 30 天 <b>{full(stats.used_30d)}</b></Figure>
      <Figure label={range + '新增安装'} value={full(days.reduce((n, day) => n + day.new, 0))}>累计 <b>{full(stats.known)}</b>，按第一次上报算</Figure>
      <Figure label="次日留存" value={percent(stats.next_day)}>第 7 天 <b>{percent(stats.day_7)}</b> · 样本 {full(stats.next_day.of)}</Figure>
      <Figure label="累计下载" value={full(stats.total.download ?? 0)}>{range} <b>{full(sum(downloads))}</b> 次</Figure>
    </div>
    <div className="ad-grid two">
      <Card title="每天在用的安装"><DayBars days={days} value={day => day.used} label="每天在用的安装数" tip={day => [['在用', day.used], ['其中新增', day.new]]} /></Card>
      <Card title="每天下载次数"><DayBars days={days} value={day => day.counts.download ?? 0} label="每天下载次数" tip={day => [['下载', day.counts.download ?? 0]]} /></Card>
    </div>
    <div className="ad-grid three">
      <Card title="在用的版本" note={range}><Bars empty="还没有数据" rows={stats.installs.map(({ os, version, n }) => ({ name: word(os) + ' ' + version, n }))} /></Card>
      <Card title="下载的安装包" note={range}><Bars empty="还没有下载" rows={by(downloads, row => word(row.os) + ' ' + row.version)} /></Card>
      <Card title="出错" note={range + '，按类别'}><Bars empty="没有上报错误" rows={by(of('error'), row => [row.props.area, row.props.kind].filter(Boolean).map(word).join(' · '))} /></Card>
    </div>
    <div className="ad-grid wide">
      <Card title="生成" note={`${range}开始 ${full(sum(of('generation_start')))} 次`}>
        {models.length ? <div className="ad-table"><table>
          <thead><tr><th>模型</th><th>类型</th><th>结束次数</th><th>成功率</th><th>平均耗时</th></tr></thead>
          <tbody>{models.map(model => <tr key={model.kind + model.model}><td>{word(model.model)}</td><td>{word(model.kind)}</td><td>{full(model.n)}</td><td>{model.rate}</td><td>{time(model.seconds)}</td></tr>)}</tbody>
        </table></div> : <p className="ad-empty">还没有生成</p>}
      </Card>
      <Card title="对话" note={`${range}开始 ${full(sum(of('chat_start')))} 次`}><Bars empty="还没有对话" rows={by(of('chat_start'), row => [row.props.agent, row.props.model].filter(Boolean).map(word).join(' · '))} /></Card>
    </div>
    <Card title="全部事件">
      {rows.length ? <div className="ad-table"><table>
        <thead><tr><th>事件</th><th>名称</th><th>今天</th><th>{range}</th><th>累计</th></tr></thead>
        <tbody>{by(rows, row => row.name).map(({ name, n }) => <tr key={name}><td>{word(name)}</td><td>{name}</td><td>{full(today.counts[name] ?? 0)}</td><td>{full(n)}</td><td>{full(stats.total[name] ?? 0)}</td></tr>)}</tbody>
      </table></div> : <p className="ad-empty">还没有收到上报</p>}
    </Card>
  </>
}

createRoot(document.getElementById('root')!).render(<Page />)
