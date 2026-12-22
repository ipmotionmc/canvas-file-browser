import { useEffect, useRef } from 'react'
import { BarChart3, CircleAlert, RefreshCw } from 'lucide-react'
import { lowQuota, noTokens, summarizeUsage, tightest, tokenText, tokens, type AccountUsage, type UsageReport } from '@core/usage'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { clock, loadAccounts, resetText, showUsage, sourceNames, useNow, useUsage, windowName } from './store'
import './usage.css'

const empty: UsageReport = { rows: [], made: [], context: {} }

/** Tokens used here, until an account runs low. */
export function UsageEntry() {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow()
  const { report, accounts, open, page } = useUsage()
  const button = useRef<HTMLButtonElement>(null)
  const today = summarizeUsage(report ?? empty, 'today', 'model', now)
  const low = tightest(accounts, now), warn = low && low.left < lowQuota
  return <>
    {open && <Overview report={report ?? empty} accounts={accounts} now={now} button={button} />}
    <button ref={button} className="usage-entry" aria-haspopup="dialog" aria-expanded={open} aria-pressed={page || undefined} data-low={warn ? low.left ? 'low' : 'out' : undefined}
      onClick={() => { useUsage.setState({ open: !open }); if (!open) void loadAccounts() }}>
      {warn && !low.left ? <CircleAlert /> : <BarChart3 />}{tr('用量')}
      <small>{!warn ? tr('今天') + ' ' + tokenText(tokens(today.total), locale)
        : !low.left ? (low.resetsAt ? clock(low.resetsAt, locale) + ' ' + tr('恢复') : tr('已用完')) : sourceNames[low.provider] + ' ' + tr('剩') + ' ' + low.left + '%'}</small>
    </button>
  </>
}

function Overview({ report, accounts, now, button }: { report: UsageReport; accounts: AccountUsage[]; now: number; button: React.RefObject<HTMLButtonElement | null> }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), asking = useUsage((s) => s.asking)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (back = false) => { useUsage.setState({ open: false }); if (back) button.current?.focus() }
    const press = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(true) } }
    const blur = () => close()
    panel.current?.focus()
    window.addEventListener('pointerdown', press, true); window.addEventListener('keydown', key, true); window.addEventListener('blur', blur)
    return () => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', blur) }
  }, [])
  const today = summarizeUsage(report, 'today', 'model', now), month = summarizeUsage(report, 'month', 'model', now)
  const used = tokens(today.total), made = month.byKind.image + month.byKind.video + month.byKind.audio
  const sources = (['codex', 'claude'] as const).filter((s) => today.bySource[s])
  return <div ref={panel} className="usage-card" role="dialog" aria-label={tr('用量')} tabIndex={-1}>
    <div className="usage-main">
      <span>{tr('今天在这里用掉的 Token')}</span>
      <div><strong>{tokenText(used, locale)}</strong><small>{tr('本月')} {tokenText(tokens(month.total), locale)}</small></div>
      {!!sources.length && <>
        <div className="usage-split" aria-hidden>{sources.map((s) => <i key={s} data-series={s} style={{ flexGrow: today.bySource[s] }} />)}</div>
        <div className="usage-legend">{sources.map((s) => <span key={s}><i data-series={s} />{sourceNames[s]} {tokenText(today.bySource[s]!, locale)}</span>)}</div>
      </>}
    </div>
    <div className="usage-accounts">
      <header><h3>{tr('订阅账号还剩')}</h3><small>{tr('含在别处的使用')}</small>
        <button aria-label={tr('刷新')} title={tr('刷新')} disabled={asking} data-busy={asking || undefined} onClick={() => void loadAccounts(true)}><RefreshCw /></button></header>
      {!accounts.length && <p>{asking ? tr('正在读取账号额度…') : tr('没有检测到已登录的 CLI')}</p>}
      <Accounts accounts={accounts} now={now} />
    </div>
    <div className="usage-made"><h3>{tr('图片视频生成')}</h3><small>{tr('本月')}</small><b>{made} {tr('次')}</b></div>
    <button className="usage-more" onClick={() => showUsage(true)}>{tr('查看明细')}</button>
  </div>
}

export function Accounts({ accounts, now }: { accounts: AccountUsage[]; now: number }) {
  const tr = useT(), locale = usePreferences((s) => s.locale)
  return <>{[...accounts].sort((a, b) => b.provider.localeCompare(a.provider)).map((a) => <section key={a.provider}>
    <h4>{sourceNames[a.provider]}</h4>
    {a.state === 'none' ? <p>{tr('这个账号没有报告额度，可能按 API 用量付费')}</p> : !a.windows.length ? <p>{tr('暂时读不到额度，请检查 CLI 登录')}</p>
      : a.windows.map((w) => {
        const over = w.resetsAt !== null && w.resetsAt <= now, left = over ? 100 : w.left, name = windowName(w, locale)
        return <div key={name} className="usage-window" data-low={left < lowQuota || undefined}>
          <span>{name}</span>
          <div role="progressbar" aria-label={sourceNames[a.provider] + ' ' + name + ' ' + tr('剩余')} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100}><i style={{ width: left + '%' }} /></div>
          <b>{left}%</b><small>{resetText(w.resetsAt, now, locale)}</small>
        </div>
      })}
  </section>)}</>
}

/** Under the composer: this conversation, and its account once that runs low. */
export function SessionUsage({ id, provider }: { id?: string; provider: 'codex' | 'claude' }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow()
  const report = useUsage((s) => s.report), accounts = useUsage((s) => s.accounts)
  const rows = report?.rows.filter((r) => r.session === id) ?? [], made = report?.made.filter((r) => r.session === id).reduce((n, r) => n + r.count, 0) ?? 0
  const used = tokens(rows.reduce((a, r) => ({ input: a.input + r.input, cached: 0, output: a.output + r.output }), noTokens())), context = id ? report?.context[id] : undefined
  const low = tightest(accounts.filter((a) => a.provider === provider), now), warn = low && low.left < lowQuota
  if (!used && !made && !warn) return null
  const full = context && Math.min(100, Math.round(context.used / context.window * 100))
  return <div className="session-usage" role="status">
    {warn && <span data-low>{sourceNames[provider]} {windowName(low, locale)}{low.left ? ' ' + tr('剩') + ' ' + low.left + '%' : ' ' + tr('已用完')}{low.resetsAt ? '，' + resetText(low.resetsAt, now, locale) : ''}</span>}
    {full !== undefined && <span title={tr('当前对话占用的上下文，接近 100% 时会自动压缩')}>{tr('上下文')} {full}%</span>}
    {!!used && <span>{tr('本会话')} {tokenText(used, locale)} Token</span>}
    {!!made && <span>{made} {tr('次生成')}</span>}
  </div>
}
