import { useState } from 'react'
import { Check, MessageCircleQuestion } from 'lucide-react'
import type { AgentQuestion, AgentRequest, AnsweredQuestions } from '@core/agent'
import { useT } from '../preferences/i18n'
import './questionPanel.css'

const OTHER = '\u0000other'

/** What the user has given for one question: the options picked, and their own words where allowed. */
interface Reply { picked: string[]; own: string }
const answered = (q: AgentQuestion, r: Reply | undefined) => !!r && (r.picked.some(p => p !== OTHER) || (r.picked.includes(OTHER) || !q.options?.length) && !!r.own.trim())
/** Options are picked by their place, since two may share a label; the answer is what the option says. */
const values = (q: AgentQuestion, r: Reply) => r.picked.flatMap(p => p === OTHER ? (r.own.trim() ? [r.own.trim()] : [])
  : q.options?.[Number(p)] ? [q.options[Number(p)].value ?? q.options[Number(p)].label] : [])
/** What the person reads when an answer could not be sent, without the transport's wording. */
const reason = (e: unknown) => String(e).replace(/^Error:\s*Error invoking remote method '[^']*':\s*(Error:\s*)?/, '')

/** An agent's questions, one step at a time: each option with what it means and which one is suggested, an answer of the
 * user's own where the agent allows it. Claude Code and Codex ask this way, and so does this client before a generation is paid for. */
export function QuestionPanel({ request, answer }: {
  request: Pick<AgentRequest, 'title' | 'detail' | 'questions' | 'purpose'>
  /** Where the answers go: back to the waiting agent, or out as the next message. */
  answer: (approved: boolean, answers: Record<string, string[]>) => Promise<void>
}) {
  const tr = useT()
  const questions = request.questions ?? []
  const [step, setStep] = useState(0), [replies, setReplies] = useState<Record<string, Reply>>({})
  const [focus, setFocus] = useState<string>(), [sending, setSending] = useState(false), [error, setError] = useState('')
  const q = questions[step], reply = q && (replies[q.id] ?? { picked: [], own: '' })
  // Words of the user's own end the card where the question says so: the steps after it are not asked.
  const ends = !!q?.otherEnds && !!reply?.picked.includes(OTHER)
  const last = step >= questions.length - 1 || ends
  const set = (next: Reply) => setReplies(all => ({ ...all, [q.id]: next }))
  const respond = async (approved: boolean) => {
    setSending(true); setError('')
    // Steps after one that ended the card are left out.
    const asked = ends ? questions.slice(0, step + 1) : questions
    const answers = Object.fromEntries(asked.map(item => [item.id, replies[item.id] ? values(item, replies[item.id]) : []]))
    try { await answer(approved, answers) }
    catch (e) { setError(reason(e)); setSending(false) }
  }
  const pick = (label: string) => {
    if (q.multiple) return set({ ...reply, picked: reply.picked.includes(label) ? reply.picked.filter(p => p !== label) : [...reply.picked, label] })
    set({ ...reply, picked: [label] })
    // A single choice moves on by itself; the last step waits for the user to submit.
    if (label !== OTHER && !last) setStep(step + 1)
  }
  if (!q) return null
  const shown = focus ?? reply.picked.find(p => p !== OTHER)
  const preview = shown === undefined ? undefined : q.options?.[Number(shown)]?.preview
  const canOwn = q.other || !q.options?.length
  return <section className="agent-request agent-ask" role="group" aria-label={tr(request.title)} data-purpose={request.purpose}>
    <header className="agent-ask-head">
      <h3>{tr(request.title)}</h3>
      {questions.length > 1 && <span className="agent-ask-steps" aria-label={tr('进度')}>{questions.map((item, i) =>
        <button key={item.id} type="button" aria-current={i === step || undefined} data-done={answered(item, replies[item.id]) || undefined}
          disabled={i > step && !questions.slice(0, i).every(prev => answered(prev, replies[prev.id]))} onClick={() => setStep(i)}>{item.header ?? i + 1}</button>)}</span>}
    </header>
    {request.detail && step === 0 && <Detail text={request.detail} label={request.purpose === 'generation' ? tr('提示词') : undefined} />}
    <div className="agent-ask-question">
      {q.header && questions.length === 1 && q.header !== request.title && <span className="agent-ask-chip">{q.header}</span>}
      <p>{q.question}</p>
      {q.multiple && <small>{tr('可以选多项')}</small>}
    </div>
    {!!q.options?.length && <div className="agent-ask-options" role={q.multiple ? 'group' : 'radiogroup'}>
      {q.options.map((option, i) => {
        const key = String(i), on = reply.picked.includes(key)
        return <button key={key} type="button" role={q.multiple ? 'checkbox' : 'radio'} aria-checked={on} data-on={on || undefined}
          onClick={() => pick(key)} onMouseEnter={() => setFocus(key)} onMouseLeave={() => setFocus(undefined)} onFocus={() => setFocus(key)} onBlur={() => setFocus(undefined)}>
          <span className="agent-ask-key">{on ? <Check /> : i + 1}</span>
          <span className="agent-ask-text"><strong>{option.label}{option.recommended && <em>{tr('推荐')}</em>}</strong>{option.description && <span>{option.description}</span>}</span>
        </button>
      })}
      {canOwn && <button type="button" role={q.multiple ? 'checkbox' : 'radio'} aria-checked={reply.picked.includes(OTHER)} data-on={reply.picked.includes(OTHER) || undefined}
        onClick={() => pick(OTHER)}><span className="agent-ask-key">{reply.picked.includes(OTHER) ? <Check /> : q.options.length + 1}</span>
        <span className="agent-ask-text"><strong>{q.otherLabel ?? tr('其他')}</strong><span>{q.otherHint ?? tr('自己写')}</span></span></button>}
    </div>}
    {preview && <pre className="agent-ask-preview">{preview}</pre>}
    {canOwn && (!q.options?.length || reply.picked.includes(OTHER)) && <input className="agent-ask-own" autoFocus type={q.secret ? 'password' : 'text'} placeholder={q.otherPlaceholder ?? tr('写下你的回答')}
      value={reply.own} onChange={e => set({ picked: q.options?.length ? (q.multiple ? reply.picked : [OTHER]) : [OTHER], own: e.target.value })}
      onKeyDown={e => { if (e.key === 'Enter' && answered(q, reply)) { e.preventDefault(); if (last) void respond(true); else setStep(step + 1) } }} />}
    {error && <p className="agent-request-error">{error}</p>}
    <div className="agent-request-actions">
      <button type="button" disabled={sending} onClick={() => void respond(false)}>{tr(request.purpose === 'generation' ? '取消' : '跳过')}</button>
      {step > 0 && <button type="button" disabled={sending} onClick={() => setStep(step - 1)}>{tr('上一步')}</button>}
      {last
        ? <button type="button" className="primary" disabled={sending || !questions.slice(0, step + 1).every(item => answered(item, replies[item.id]))} onClick={() => void respond(true)}>{tr('提交')}</button>
        : <button type="button" className="primary" disabled={!answered(q, reply)} onClick={() => setStep(step + 1)}>{tr('下一步')}</button>}
    </div>
  </section>
}

/** What was asked and what the user answered, left in the conversation once the card closes. */
export function AnsweredCard({ answered }: { answered: AnsweredQuestions }) {
  const tr = useT()
  return <div className="agent-answered" data-skipped={answered.skipped || undefined}>
    <div className="agent-answered-title"><MessageCircleQuestion /><span>{tr(answered.title)}</span><em>{tr(answered.skipped ? (answered.purpose === 'generation' ? '已取消' : '已跳过') : '已回答')}</em></div>
    {answered.questions.map((q, i) => <div className="agent-answered-item" key={i}>
      <span className="agent-answered-q">{q.header && <b>{q.header}</b>}{q.question}</span>
      {!answered.skipped && <span className="agent-answered-a">{q.answer.join('、') || tr('未回答')}</span>}
    </div>)}
  </div>
}

/** What the question is about, such as the prompt about to be paid for: a few lines first, the whole of it on demand. */
function Detail({ text, label }: { text: string; label?: string }) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const long = text.length > 160 || text.split('\n').length > 4
  return <div className="agent-ask-detail" data-open={open || undefined}>
    {label && <span className="agent-ask-detail-label">{label}</span>}
    <p>{text}</p>
    {long && <button type="button" onClick={() => setOpen(!open)}>{tr(open ? '收起' : '展开全文')}</button>}
  </div>
}
