import { useEffect, useState } from 'react'
import { ArrowLeft, Download, X } from 'lucide-react'
import { lowQuota, summarizeUsage, tightest, tokenText, tokens, usageCsv, dayOf, type UsageGroup, type UsageRange, type UsageSpan } from '@core/usage'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { native } from '../sources/runtime'
import { browserLogin, loadBohu, useBohu } from '../account/store'
import { Balances, NoBalance, share, useDay, useExpiry } from './Balances'
import { Landscape, Moon } from './Landscape'
import { Accounts, Missing, type OpenSettings } from './UsageEntry'
import { connected, leftText, loadAccounts, loadGeneration, loadUsage, plans, seriesNames, showUsage, sourceNames, useNow, useUsage, windowName, withoutLimits } from './store'
import './usage.css'

type Metric = 'tokens' | 'made'
const seriesOf = { tokens: ['codex', 'claude'], made: ['video', 'image', 'audio'] } as const
const ranges = { week: '近 7 天', days30: '近 30 天', days60: '近 60 天' } as const
type Range = keyof typeof ranges & UsageRange

export function UsagePage({ settings }: { settings: OpenSettings }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow(), day = useDay(), expiry = useExpiry()
  const { report, accounts, asked, generation } = useUsage(), { status, waiting } = useBohu()
  const [range, setRange] = useState<Range>('days30'), [group, setGroup] = useState<UsageGroup>('project'), [metric, setMetric] = useState<Metric>('tokens')
  const [picked, pick] = useState<string | null>(null)
  useEffect(() => { void loadUsage(); void loadAccounts(); void loadGeneration(); if (native) void loadBohu(true) }, [])
  const known = report ?? { rows: [], made: [], context: {} }
  const sum = summarizeUsage(known, range, group, now), part = picked ? summarizeUsage(known, picked as UsageSpan, group, now) : sum
  const series = seriesOf[metric], show = (n: number) => metric === 'tokens' ? tokenText(n, locale) : n + ' ' + tr('次')
  const count = (s: typeof sum) => s.byKind.image + s.byKind.video + s.byKind.audio
  const used = tokens(sum.total), made = count(sum), total = metric === 'tokens' ? used : made
  const all = metric === 'tokens' ? tokens(part.total) : count(part), lines = [...part.lines].sort((a, b) => b[metric] - a[metric] || b.tokens - a.tokens || b.made - a.made)
  const of = (s: typeof sum, name: (typeof series)[number]) => s.days.reduce((n, d) => n + d[name], 0)
  const account = status?.signedIn ? status : null, wallet = account?.wallet, own = plans(accounts, !!account), low = tightest(own, now)
  const left = account ? wallet && wallet.granted > 0 ? share(wallet.remaining, wallet.granted) : null : low ? low.left : null
  const limit = account ? 'Token' : low ? sourceNames[low.provider] + ' ' + windowName(low, locale) : ''
  const span = tr(ranges[range]), choose = (next: Range) => { setRange(next); pick(null) }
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
      <div className="usage-scene">
        <div className="usage-sky">
          <div className="usage-hero">
            {account ? <>
              <h1>{tr('Token 还剩')}</h1>
              <strong>{wallet ? tokenText(wallet.remaining, locale) : '—'}</strong>
              <p>{wallet && account.gift !== 'preparing' && account.gift !== 'disabled' ? <>{tr('已用')} {tokenText(wallet.used, locale)} · {tr('累计获得')} {tokenText(wallet.granted, locale)}</> : <NoBalance status={account} />}</p>
              {wallet?.expiring && <p className="usage-warn">{expiry(tokenText(wallet.expiring.amount, locale), wallet.expiring.at)}</p>}
            </> : <>
              <h1>{span} · {tr('在这里用掉的 Token')}</h1>
              <strong>{tokenText(used, locale)}</strong>
              {native && status && <p>{tr('登录唐伯虎账号，可以看到 Token、媒体积分和云盘空间')}<button disabled={waiting} onClick={() => void browserLogin()}>{tr(waiting ? '等待授权…' : '登录')}</button></p>}
            </>}
          </div>
          {left !== null && <figure className="usage-phase" data-low={left < lowQuota || undefined}><Moon left={left} label={limit + ' ' + leftText(left, locale)} /><figcaption>{!account && <small>{limit}</small>}{left ? leftText(left, locale) : tr('已用完')}</figcaption></figure>}
        </div>
        <Landscape days={sum.days} series={series} show={show} picked={picked} pick={pick} />
        {!total && <p className="usage-quiet">{tr(metric === 'made' ? '生成图片或视频后，这里会显示用量' : '和 Agent 对话后，这里会显示用量')}</p>}
      </div>

      <div className="usage-bar">
        {choice('图表内容', metric, setMetric, [['tokens', 'Token'], ['made', '生成次数']])}
        <div className="usage-legend">{series.map((s) => <span key={s}><i data-series={s} />{tr(seriesNames[s])} <b>{metric === 'tokens' ? tokenText(of(sum, s), locale) : of(sum, s)}</b></span>)}
          {metric === 'tokens' && used > 0 && <span className="usage-cached">{tr('其中缓存')} {Math.round(sum.total.cached / used * 100)}%</span>}</div>
        {choice('时间范围', range, choose, Object.entries(ranges) as [Range, string][])}
      </div>

      <div className="usage-balances">
        {account && <Balances status={account} works={() => settings('works')} />}
        {!account && <section className="usage-balance"><h3>{tr('图片视频生成')}<small>{span}</small></h3><strong>{made}<small> {tr('次')}</small></strong>
          {!made && !generation && <Missing text="还没有配置生成服务" action={native ? '去配置' : undefined} go={() => settings('media')} />}</section>}
        {(!account || connected(own)) && <section className="usage-accounts"><h3>{tr('订阅账号还剩')}<small>{tr('含在别处的使用')}</small></h3>
          <Accounts accounts={own} now={now} />
          {!connected(own) && <Missing text={withoutLimits(own, asked)} action={asked ? '去连接' : undefined} go={() => settings('agent')} />}</section>}
      </div>

      <div className="usage-detail">
        <div className="usage-detail-head">
          {choice('分组方式', group, setGroup, [['project', '按项目'], ['model', '按模型'], ['session', '按会话']], 'usage-tabs')}
          {picked && <button className="usage-picked" aria-label={tr('显示全部日期')} title={tr('显示全部日期')} onClick={() => pick(null)}>{day(new Date(picked + 'T12:00').getTime())}<X /></button>}
          <button className="usage-save" disabled={!used && !made} onClick={save}><Download />{tr('导出 CSV')}</button>
        </div>
        <ul className="usage-lines">{lines.map((l) => {
          const of = all ? Math.round(l[metric] / all * 100) : 0
          return <li key={l.key} title={group === 'project' ? l.key : l.name}>
            <div><b>{group === 'session' ? tr(l.name) : l.name}</b>{l.note && <small>{l.note in seriesNames ? tr(seriesNames[l.note as keyof typeof seriesNames]) : l.note}</small>}</div>
            <span>{metric === 'tokens' ? <><small>{l.made ? l.made + ' ' + tr('次生成') : ''}</small>{l.tokens ? tokenText(l.tokens, locale) : '–'}</>
              : <><small>{l.tokens ? tokenText(l.tokens, locale) + ' Token' : ''}</small>{l.made ? show(l.made) : '–'}</>}</span>
            <em>{of}%</em>{of > 0 && <i style={{ width: of + '%' }} />}
          </li>
        })}</ul>
        {!lines.length && <p>{tr('这段时间还没有用量')}</p>}
        <p className="usage-note">{tr(account ? '山的高低和下面的明细只统计在这台电脑上发起的对话和生成，剩余额度按整个账号计算。' : '只统计在这里发起的对话和生成，从启用统计时开始，记录保存在本机。')}</p>
      </div>
    </main>
  </section>
}
