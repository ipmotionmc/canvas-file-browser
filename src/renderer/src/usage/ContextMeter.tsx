import { useEffect, useRef, useState } from 'react'
import { FoldVertical, LoaderCircle } from 'lucide-react'
import { agentBusy, type AgentSession } from '@core/agent'
import { contextDetail, contextParts, noTokens, tokenText, tokens, type ContextPart } from '@core/usage'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { Popover } from '../ui/Popover'
import { toast } from '../ui/ops'
import { useUsage } from './store'
import './usage.css'

const names: Record<ContextPart, string> = { results: '工具结果', talk: '对话内容', rest: '对话与系统说明', system: '系统与工具说明', skills: '技能', memory: '记忆文件' }

/** In the composer: how full this conversation's context is. A click tells what fills it and makes room. */
export function ContextMeter({ session }: { session: AgentSession }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), use = useUsage((s) => s.report?.context[session.id])
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null)
  useEffect(() => setOpen(false), [session.id])
  useEffect(() => {
    if (!open) return
    void window.desktop.agent.context(session.id).catch(() => {})
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, session.id])
  if (!use) return null
  const full = Math.min(100, Math.round(use.used / use.window * 100)), near = use.used / (use.compactAt ?? use.window) > .8
  const label = tr('上下文') + ' ' + full + '%'
  return <>
    <button ref={button} type="button" className="context-meter" data-near={near || undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label + ' · ' + tr('查看明细')} onClick={() => setOpen(!open)}>
      <svg viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="7.5" pathLength="100" strokeDasharray={Math.max(full, 2) + ' 100'} transform="rotate(-90 10 10)" /></svg>
      <span>{full}%</span>
    </button>
    {open && <Popover anchor={button} close={() => setOpen(false)} className="context-card" label={tr('上下文')}><Details session={session} full={full} near={near} locale={locale} close={() => setOpen(false)} /></Popover>}
  </>
}

function Details({ session, full, near, locale, close }: { session: AgentSession; full: number; near: boolean; locale: string; close: () => void }) {
  const tr = useT(), report = useUsage((s) => s.report)!, use = report.context[session.id]
  const [asked, ask] = useState(false)
  const busy = agentBusy(session.status), text = (n: number) => tokenText(n, locale)
  const detail = contextDetail(use, session.messages)
  const parts = contextParts.flatMap((id) => detail.parts[id] ? [{ id, tokens: detail.parts[id]! }] : []), most = Math.max(...parts.map((p) => p.tokens), 1)
  const spent = tokens(report.rows.filter((r) => r.session === session.id).reduce((a, r) => ({ input: a.input + r.input, cached: 0, output: a.output + r.output }), noTokens()))
  const made = report.made.filter((r) => r.session === session.id).reduce((n, r) => n + r.count, 0)
  const compact = async () => {
    ask(true)
    try { await window.desktop.agent.compact(session.id) }
    catch (error) { toast((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { kind: 'bad' }) }
    finally { ask(false) }
  }
  return <>
    <header><h3>{tr('上下文')}</h3><strong data-near={near || undefined}>{full}%</strong></header>
    <div className="context-bar" role="progressbar" aria-label={tr('上下文')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={full} data-near={near || undefined}>
      <i style={{ width: Math.max(full, 1) + '%' }} />{use.compactAt && use.compactAt < use.window && <u style={{ left: use.compactAt / use.window * 100 + '%' }} />}
    </div>
    <p>{text(use.used)} / {text(use.window)}{' · '}{use.compactAt ? tr('到 {n}% 时自动压缩').replace('{n}', String(Math.round(use.compactAt / use.window * 100))) : tr('接近用满时自动压缩')}</p>
    {!!parts.length && <ul>{parts.map(({ id, tokens: n }) => <li key={id}>
      <span>{tr(names[id])}</span><i aria-hidden><b style={{ width: n / most * 100 + '%' }} /></i><em>{text(n)}</em>
      {id === 'results' && !!detail.tools.length && <small>{detail.tools.slice(0, 3).map((t) => tr(t.name) + ' ' + text(t.tokens)).join(' · ')}</small>}
    </li>)}</ul>}
    <button type="button" className="context-compact" disabled={busy || asked || !session.providerSessionId} onClick={() => { close(); void compact() }}>
      {asked ? <LoaderCircle className="spin" /> : <FoldVertical />}{tr('压缩会话')}</button>
    <p className="context-note">{busy ? tr('本轮结束后可以压缩') : tr('把前面的内容总结成摘要，腾出空间。聊天记录仍会保留。')}</p>
    {(!!spent || !!made) && <footer>{tr('本会话累计')} {text(spent)} Token{!!made && ' · ' + made + ' ' + tr('次生成')}</footer>}
  </>
}

/** Between messages: the conversation was summarized here. */
export function CompactNotice({ compact, text }: { text: string; compact: NonNullable<AgentSession['messages'][number]['compact']> }) {
  const tr = useT(), locale = usePreferences((s) => s.locale)
  return <div className="compact-notice" role="note"><span>{tr(text)}{compact.from && compact.to ? ' · ' + tokenText(compact.from, locale) + ' → ' + tokenText(compact.to, locale) : ''}</span></div>
}
