import type { AgentEvent, AgentMessage, AgentSession } from '@core/agent'
import type { PhoneSession, PhoneSessionEvent } from '@core/phone'
import type { Tab } from '../httpHost'

const everyMs = 250
/** The beginning of the last message, for the list of conversations. */
const line = (session: AgentSession) => {
  let last: AgentMessage | undefined
  for (let i = session.messages.length; !last && i--;) if (['user', 'assistant'].includes(session.messages[i].role) && session.messages[i].text.trim()) last = session.messages[i]
  return last && { preview: last.text.slice(0, 160).replace(/[#*`>|\s]+/g, ' ').trim().slice(0, 80) }
}
const head = (session: AgentSession): AgentSession => ({ ...session, messages: [], partial: true, ...line(session) })

/** A conversation can hold megabytes, and the client's own window gets all of it several times a second. A phone
 * gets the list first, one conversation when it is opened, and from then on only the messages that changed. */
export function phoneConversations(tabs: () => Iterable<Tab>, find: (id: string) => AgentEvent | undefined) {
  /** What the phones that read this conversation have: a number for the state and each message as it was sent. */
  const known = new Map<string, { rev: number; parts: string[] }>()
  const reading = new WeakMap<Tab, Set<string>>(), waiting = new Map<string, { event: AgentEvent; timer: NodeJS.Timeout }>()
  let count = 0
  const readers = (id: string) => [...tabs()].filter(tab => reading.get(tab)?.has(id))
  const tell = ({ session, approvalMode }: AgentEvent) => {
    const base: PhoneSessionEvent = { type: 'session', session: head(session), ...(approvalMode && { approvalMode }) }
    const near = new Set(readers(session.id)), old = known.get(session.id)
    let patch: PhoneSessionEvent['patch']
    if (near.size && old) {
      const parts = session.messages.map(message => JSON.stringify(message))
      let from = 0
      while (from < parts.length && from < old.parts.length && parts[from] === old.parts[from]) from++
      const same = from === parts.length && from === old.parts.length, rev = same ? old.rev : ++count
      patch = { base: old.rev, rev, from, messages: session.messages.slice(from) }
      known.set(session.id, { rev, parts })
    } else if (!near.size) known.delete(session.id)
    for (const tab of tabs()) tab.send('agent:event', near.has(tab) && patch ? { ...base, patch } : base)
  }
  return {
    head,
    /** Everything of one conversation. The tab hears its changes from now on, and only this one's. */
    open(tab: Tab, id: string): PhoneSession {
      const now = find(id)
      if (!now) throw Error('找不到这段对话')
      const { session, approvalMode } = now
      reading.set(tab, new Set([id]))
      const old = known.get(id), parts = session.messages.map(message => JSON.stringify(message))
      // Other phones reading it keep their number, so their next change still fits.
      if (!old || old.parts.length !== parts.length || parts.some((part, i) => part !== old.parts[i])) {
        if (old && readers(id).length > 1) tell(now)
        else known.set(id, { rev: ++count, parts })
      }
      return { session: { ...session, ...line(session) }, rev: known.get(id)!.rev, ...(approvalMode && { approvalMode }) }
    },
    event(event: AgentEvent) {
      const { id } = event.session, before = waiting.get(id)
      if (before) { before.event = event; return }
      waiting.set(id, { event, timer: setTimeout(() => { const last = waiting.get(id)!.event; waiting.delete(id); tell(last) }, everyMs) })
    },
    close() { for (const { timer } of waiting.values()) clearTimeout(timer); waiting.clear(); known.clear() },
  }
}
