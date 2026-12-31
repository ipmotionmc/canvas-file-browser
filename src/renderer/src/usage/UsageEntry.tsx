import { useEffect, useRef } from 'react'
import { CircleAlert, RefreshCw } from 'lucide-react'
import { lowQuota, summarizeUsage, tightest, tokenText, tokens, type AccountUsage, type UsageReport } from '@core/usage'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { native } from '../sources/runtime'
import { useBohu } from '../account/store'
import { Balances, NoBalance, share, useExpiry } from './Balances'
import { Hills, Moon } from './Landscape'
import { accountText, connected, leftText, loadAccounts, loadGeneration, plans, resetText, showUsage, sourceNames, useNow, useUsage, windowName, withoutLimits } from './store'
import './usage.css'

const empty: UsageReport = { rows: [], made: [], context: {} }

export type OpenSettings = (section?: 'agent' | 'media' | 'works') => void

/** A ring for the tightest account limit. Pointing at it tells what was used here, a click shows more. */
export function UsageEntry({ settings }: { settings: OpenSettings }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow()
  const { report, accounts, open, page, asked } = useUsage()
  const button = useRef<HTMLButtonElement>(null)
  const today = tokenText(tokens(summarizeUsage(report ?? empty, 'today', 'model', now).total), locale)
  const low = tightest(accounts, now), used = low ? 100 - low.left : 0
  return <>{open && <Overview report={report ?? empty} accounts={accounts} now={now} button={button} settings={settings} />}<div className="usage-spot">
    <button ref={button} className="usage-entry" aria-label={tr('用量')} aria-describedby="usage-tip" aria-haspopup="dialog" aria-expanded={open} aria-pressed={page || undefined} data-low={low && low.left < lowQuota ? low.left ? 'low' : 'out' : undefined}
      onPointerEnter={() => void loadAccounts()} onClick={() => { useUsage.setState({ open: !open }); if (!open) { void loadAccounts(); void loadGeneration() } }}>
      <svg viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="7.5" pathLength="100" strokeDasharray={Math.max(used, low ? 2 : 0) + ' 100'} transform="rotate(-90 10 10)" /></svg>
    </button>
    {!open && <div id="usage-tip" className="usage-tip" role="tooltip">
      <b>{tr('今天在这里用了')} {today} Token</b>
      <span>{low ? sourceNames[low.provider] + ' ' + windowName(low, locale) + ' ' + (low.left ? tr('剩') + ' ' + low.left + '%' : tr('已用完')) + (low.resetsAt ? ' · ' + resetText(low.resetsAt, now, locale) : '') : tr(withoutLimits(accounts, asked))}</span>
    </div>}
  </div></>
}

function Overview({ report, accounts, now, button, settings }: { settings: OpenSettings; report: UsageReport; accounts: AccountUsage[]; now: number; button: React.RefObject<HTMLButtonElement | null> }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), { asking, asked, generation } = useUsage()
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
  const status = useBohu((s) => s.status), account = status?.signedIn ? status : null, wallet = account?.wallet, own = plans(accounts, !!account), expiry = useExpiry()
  const today = summarizeUsage(report, 'today', 'model', now), week = summarizeUsage(report, 'week', 'model', now), month = summarizeUsage(report, 'days30', 'model', now)
  const used = tokens(today.total), made = month.byKind.image + month.byKind.video + month.byKind.audio, low = tightest(own, now)
  const left = account ? wallet && wallet.granted > 0 ? share(wallet.remaining, wallet.granted) : null : low ? low.left : null
  const leave = (section: 'agent' | 'media' | 'works') => { useUsage.setState({ open: false }); settings(section) }
  return <div ref={panel} className="usage-card" role="dialog" aria-label={tr('用量')} tabIndex={-1}>
    <div className="usage-scene">
      <div className="usage-sky">
        <div className="usage-hero">
          <h2>{tr(account ? 'Token 还剩' : '今天在这里用掉的 Token')}</h2>
          <strong>{account ? wallet ? tokenText(wallet.remaining, locale) : '—' : tokenText(used, locale)}</strong>
          <p>{account && (!wallet || account.gift === 'preparing' || account.gift === 'disabled') ? <NoBalance status={account} /> : account ? <>{tr('今天在这里用了')} {tokenText(used, locale)}</> : <>{tr('近 30 天')} {tokenText(tokens(month.total), locale)}</>}</p>
          {wallet?.expiring && <p className="usage-warn">{expiry(tokenText(wallet.expiring.amount, locale), wallet.expiring.at)}</p>}
        </div>
        {left !== null && <figure className="usage-phase" data-low={left < lowQuota || undefined}><Moon left={left} label={leftText(left, locale)} /><figcaption>{!account && low && <small>{sourceNames[low.provider]}</small>}{left ? leftText(left, locale) : tr('已用完')}</figcaption></figure>}
      </div>
      {tokens(week.total) > 0 && <><Hills small days={week.days} series={['codex', 'claude']} /><span className="usage-span">{tr('近 7 天')}</span></>}
    </div>
    {account && (wallet?.media || account.space) && <div className="usage-balances"><Balances status={account} /></div>}
    {(!account || connected(own)) && <div className="usage-accounts">
      <header><h3>{tr('订阅账号还剩')}</h3><small>{tr('含在别处的使用')}</small>
        <button aria-label={tr('刷新')} title={tr('刷新')} disabled={asking} data-busy={asking || undefined} onClick={() => void loadAccounts(true)}><RefreshCw /></button></header>
      <Accounts accounts={own} now={now} />
      {!connected(own) && <Missing text={withoutLimits(own, asked)} action={asked ? '去连接' : undefined} go={() => leave('agent')} />}
    </div>}
    {!account && <div className="usage-made"><h3>{tr('图片视频生成')}</h3>{!made && !generation ? <Missing text="未配置" action={native ? '去配置' : undefined} go={() => leave('media')} />
      : <><small>{tr('近 30 天')}</small><b>{made} {tr('次')}</b></>}</div>}
    <button className="usage-more" onClick={() => showUsage(true)}>{tr('查看明细')}</button>
  </div>
}

export function Missing({ text, action, go }: { text: string; action?: string; go: () => void }) {
  const tr = useT()
  return <p className="usage-missing">{tr(text)}{action && <button onClick={go}>{tr(action)}</button>}</p>
}

export function Accounts({ accounts, now }: { accounts: AccountUsage[]; now: number }) {
  const tr = useT(), locale = usePreferences((s) => s.locale)
  // Signed out everywhere is one message, not one for each.
  return <>{!connected(accounts) ? null : [...accounts].sort((a, b) => b.provider.localeCompare(a.provider)).map((a) => <section key={a.provider}>
    <h4>{sourceNames[a.provider]}{a.state !== 'ok' && !a.windows.length && <small>{tr(accountText[a.state])}</small>}</h4>
    {a.windows.map((w) => {
        const over = w.resetsAt !== null && w.resetsAt <= now, left = over ? 100 : w.left, name = windowName(w, locale)
        return <div key={name} className="usage-window" data-low={left < lowQuota || undefined}>
          <span>{name}</span>
          <div role="progressbar" aria-label={sourceNames[a.provider] + ' ' + name + ' ' + tr('剩余')} aria-valuenow={left} aria-valuemin={0} aria-valuemax={100}><i style={{ width: left + '%' }} /></div>
          <b>{left}%</b><small>{resetText(w.resetsAt, now, locale)}</small>
        </div>
      })}
  </section>)}</>
}

/** Under the composer, only when it matters: this conversation's account is running low. */
export function LowAccount({ provider }: { provider: 'codex' | 'claude' }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), now = useNow(), accounts = useUsage((s) => s.accounts)
  const low = tightest(accounts.filter((a) => a.provider === provider), now)
  if (!low || low.left >= lowQuota) return null
  return <div className="low-account" role="status"><CircleAlert aria-hidden />{sourceNames[provider]} {windowName(low, locale)} {low.left ? tr('剩') + ' ' + low.left + '%' : tr('已用完')}{low.resetsAt ? ' · ' + resetText(low.resetsAt, now, locale) : ''}</div>
}
