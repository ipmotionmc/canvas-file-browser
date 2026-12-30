import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, ChevronsDownUp } from 'lucide-react'
import { agentBusy, type AgentSession } from '@core/agent'
import { contextDetail, contextLimits, contextParts, noTokens, tokenText, tokens, type ContextAnswer, type ContextItem, type ContextPart } from '@core/usage'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import type { Locale } from '@core/preferences'
import { Popover } from '../ui/Popover'
import { toast } from '../ui/ops'
import { phone } from '../sources/runtime'
import { agoText, sourceNames, useNow, useUsage } from './store'
import './usage.css'

const names: Record<ContextPart, string> = { results: '工具结果', talk: '对话内容', rest: '对话与系统说明', tools: '系统工具', mcp: 'MCP 工具', prompt: '系统提示词', system: '系统与工具说明', skills: '技能', notes: 'MCP 使用说明', agents: '子 Agent', memory: '记忆文件' }

/** In the composer: how full this conversation's context is. A click tells what fills it and makes room. */
export function ContextMeter({ session }: { session: AgentSession }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), use = useUsage((s) => s.report?.context[session.id])
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null)
  useEffect(() => setOpen(false), [session.id])
  useEffect(() => {
    if (!open) return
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

function Details({ session, full, near, locale, close }: { session: AgentSession; full: number; near: boolean; locale: Locale; close: () => void }) {
  const tr = useT(), report = useUsage((s) => s.report)!, use = report.context[session.id], now = useNow()
  const [answer, setAnswer] = useState<ContextAnswer>({}), [saving, setSaving] = useState(false)
  const load = () => window.desktop.agent.context(session.id).then((a) => a ?? {}, () => ({}))
  useEffect(() => { let on = true; void load().then((a) => { if (on) setAnswer(a) }); return () => { on = false } }, [session.id, use.used, use.window])
  const busy = agentBusy(session.status), text = (n: number) => tokenText(n, locale), share = (n: number) => n > 0 && n / use.window < .0005 ? '<0.1%' : (n / use.window * 100).toFixed(1) + '%'
  const detail = contextDetail(use, session.messages)
  const parts = contextParts.flatMap((id) => detail.parts[id] ? [{ id, tokens: detail.parts[id]! }] : [])
  const buffer = use.buffer ?? (use.compactAt ? use.window - use.compactAt : 0), free = Math.max(0, use.window - use.used - buffer)
  const spent = tokens(report.rows.filter((r) => r.session === session.id).reduce((a, r) => ({ input: a.input + r.input, cached: 0, output: a.output + r.output }), noTokens()))
  const made = report.made.filter((r) => r.session === session.id).reduce((n, r) => n + r.count, 0)
  const compacted = session.messages.findLast((m) => m.compact && !m.compact.failed)?.at
  // The names behind a part, where they are known.
  const lists: Record<string, ContextItem[] | undefined> = { ...answer.lists, results: detail.tools.map((t) => ({ ...t, name: tr(t.name) })) }
  const said = (error: unknown) => toast((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { kind: 'bad' })
  const compact = async () => { try { await window.desktop.agent.compact(session.id) } catch (error) { said(error) } }
  const limit = async (value: string) => {
    setSaving(true); setAnswer((a) => ({ ...a, limit: +value || undefined }))
    try { await window.desktop.agent.setContextLimit(session.id, +value || null) } catch (error) { said(error) }
    setAnswer(await load()); setSaving(false)
  }
  // A limit above what the model holds would change nothing.
  const limits = contextLimits[session.provider].filter((n) => n === answer.limit || answer.limit || n < use.window)
  const row = (id: string, name: string, n: number, out = false) => {
    const items = lists[id], cells = <><i aria-hidden /><span>{tr(name)}{!!items?.length && <small>{items.length}<ChevronRight aria-hidden /></small>}</span><em>{text(n)}</em><b>{out ? '—' : share(n)}</b></>
    return items?.length ? <details key={id} name="context-part" data-part={id}><summary>{cells}</summary>
      <ol>{items.map((item, i) => <li key={i} title={item.from ? item.from + ' · ' + item.name : item.name}><span>{item.name}{item.from && <small> {item.from}</small>}</span><em>{text(item.tokens)}</em></li>)}</ol></details>
      : <div key={id} data-part={id}>{cells}</div>
  }
  return <>
    <h3>{tr('上下文')}</h3>
    <div className="context-total"><strong data-near={near || undefined}>{tr('已用 {n}%').replace('{n}', String(full))}</strong><span>{text(use.used)} / {text(use.window)}</span></div>
    <div className="context-bar" role="progressbar" aria-label={tr('上下文')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={full}>
      {parts.length ? parts.map((p) => <i key={p.id} data-part={p.id} style={{ width: p.tokens / use.window * 100 + '%' }} />) : <i data-part="rest" style={{ width: full + '%' }} />}
      {buffer > 0 && <i data-part="buffer" style={{ width: buffer / use.window * 100 + '%' }} />}
    </div>
    {!phone ? <>
      <label className="context-limit" title={tr('对所有 {cli} 会话生效').replace('{cli}', sourceNames[session.provider])}><span>{tr('自动压缩上限')}</span><span className="context-choice"><select value={answer.limit ?? ''} disabled={saving} onChange={(e) => void limit(e.target.value)}>
        <option value="">{tr('自动')}</option>{limits.map((n) => <option key={n} value={n}>{text(n)}</option>)}</select><ChevronDown aria-hidden /></span></label>
      <p>{busy ? tr('修改后从下一条消息起生效。') : tr('调低更省额度，较早的内容会更早被总结。')}</p>
    </> : <p>{use.compactAt ? tr('到 {n}% 时自动压缩').replace('{n}', String(Math.round(use.compactAt / use.window * 100))) : tr('接近用满时自动压缩')}</p>}
    <div className="context-parts" tabIndex={-1}>
      <section>{parts.map((p) => row(p.id, names[p.id], p.tokens))}</section>
      <section>{buffer > 0 && row('buffer', '自动压缩预留', buffer)}{row('free', '剩余空间', free)}</section>
      {use.later && <section>{!!use.later.mcp && row('later', 'MCP 工具（按需加载）', use.later.mcp, true)}{!!use.later.system && row('later-system', '系统工具（按需加载）', use.later.system, true)}</section>}
      {use.estimated && <p>{tr('总量是准确值，分类按会话记录估算。')}</p>}
    </div>
    <footer>
      <p><span>{busy ? tr('本轮结束后可以压缩') : compacted ? tr('{time}压缩过').replace('{time}', agoText(compacted, now, locale)) : tr('压缩后聊天记录仍保留')}</span>
        {(!!spent || !!made) && <span>{[!!spent && tr('累计') + ' ' + text(spent) + ' Token', !!made && made + ' ' + tr('次生成')].filter(Boolean).join(' · ')}</span>}</p>
      <button type="button" className="context-compact" disabled={busy || !session.providerSessionId} title={tr('把前面的内容总结成摘要，腾出空间。聊天记录仍会保留。')} onClick={() => { close(); void compact() }}>
        <ChevronsDownUp />{tr('压缩会话')}</button>
    </footer>
  </>
}

/** Between messages: the conversation was summarized here. */
export function CompactNotice({ compact, text }: { text: string; compact: NonNullable<AgentSession['messages'][number]['compact']> }) {
  const tr = useT(), locale = usePreferences((s) => s.locale)
  return <div className="compact-notice" role="note"><span>{tr(text)}{compact.failed ? ' · ' + tr(compact.failed) : ''}{compact.from && compact.to ? ' · ' + tokenText(compact.from, locale) + ' → ' + tokenText(compact.to, locale) : ''}</span></div>
}
