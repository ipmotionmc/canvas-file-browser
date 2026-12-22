import { ArrowUp, ListEnd, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import type { AgentSession, QueuedPrompt } from '@core/agent'
import { useT } from '../preferences/i18n'
import { toast } from '../ui/ops'
import { draftKey, useAgent } from './store'

export function PromptQueue({ session, focus }: { session: AgentSession; focus(): void }) {
  const tr = useT()
  const [pending, setPending] = useState(false)
  const sending = useAgent(s => s.sending)
  const queue = session.queue ?? []
  const act = async (item: QueuedPrompt, action: 'now' | 'edit' | 'remove') => {
    if (pending || sending) return
    const { text, skill, references } = item
    const draft = useAgent.getState().drafts[session.id]
    if (action === 'edit' && (draft?.text || draft?.skill || draft?.references.length)) {
      toast(tr('请先处理输入框中的草稿'))
      return
    }
    setPending(true)
    try {
      await window.desktop.agent.followUp({
        action: action === 'edit' ? 'remove' : action, sessionId: session.id, runId: session.runId, id: item.id,
      })
      if (action === 'edit') {
        const state = useAgent.getState()
        state.restoreDraft(session.id, {text, skill, references})
        if (draftKey(state) === session.id) focus()
      }
    } catch (error) { toast(String(error), { kind: 'bad' }) }
    finally { setPending(false) }
  }
  const sendLabel = session.runId ? tr('追加到本轮') : tr('立即发送')
  return <section className="prompt-queue" aria-label={tr('待发送')}>
    <header><ListEnd size={14} />{tr('待发送')} · {queue.length}</header>
    <div>{queue.map((item, i) => (
      <div key={item.id} className="queued-prompt">
        <small>{item.automatic ? i + 1 : tr('已暂停')}</small>
        <span title={[item.text, item.skill?.title, ...item.references.map(f => f.name)].filter(Boolean).join('\n')}>{item.text}</span>
        <button disabled={pending || sending} title={tr('取回编辑')} aria-label={tr('取回编辑')} onClick={() => void act(item, 'edit')}><Pencil /></button>
        <button disabled={pending || sending} title={tr('移出队列')} aria-label={tr('移出队列')} onClick={() => void act(item, 'remove')}><X /></button>
        <button disabled={pending || sending || (!!session.runId && !session.canSteer)}
          title={sendLabel} aria-label={sendLabel} onClick={() => void act(item, 'now')}><ArrowUp /></button>
      </div>
    ))}</div>
  </section>
}
