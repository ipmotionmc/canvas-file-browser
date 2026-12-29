import type { AgentEvent, AgentMessage, AgentSession } from '@core/agent'
import type { PhoneSession, PhoneSessionEvent } from '@core/phone'
import type { Transport } from '../../../preload/api'

type AgentApi = Window['desktop']['agent']
/** Puts conversations back together from what src/main/phone/conversations.ts sends, so that the rest of the
 * application sees whole sessions. A conversation nobody opened yet is `partial` and has no messages. */
export function phoneAgent(api: AgentApi, transport: Transport) {
  /** Changes that overtook the conversation they belong to. */
  let early: PhoneSessionEvent[] = []
  let open: { id: string; rev: number; messages: AgentMessage[] } | undefined, reading: { id: string; done: Promise<void> } | undefined
  const listeners = new Set<(event: AgentEvent) => void>()
  const whole = (session: AgentSession): AgentSession => open?.id === session.id ? { ...session, messages: open.messages, partial: undefined } : session
  const tell = (event: AgentEvent) => { for (const listener of [...listeners]) listener(event) }
  const take = (event: PhoneSessionEvent) => {
    const { patch, ...rest } = event
    if (patch && open?.id === event.session.id && patch.rev !== open.rev) {
      if (patch.base !== open.rev) return void read(open.id).catch(() => {})
      open = { id: open.id, rev: patch.rev, messages: [...open.messages.slice(0, patch.from), ...patch.messages] }
    }
    tell({ ...rest, session: whole(event.session) })
  }
  const read = (id: string): Promise<void> => {
    if (reading?.id === id) return reading.done
    early = []
    const done = transport.invoke('phone:conversation', id).then(({ session, rev, approvalMode }: PhoneSession) => {
      // Somebody opened another one meanwhile.
      if (reading?.done !== done) return
      open = { id, rev, messages: session.messages }
      reading = undefined
      tell({ type: 'session', session, ...(approvalMode && { approvalMode }) })
      // Only what is newer than the answer. Numbers grow.
      for (const event of early.splice(0)) if (!event.patch || event.patch.rev > open.rev) take(event)
    }).finally(() => { if (reading?.done === done) reading = undefined })
    reading = { id, done }
    return done
  }
  transport.on('agent:event', (_event, event: PhoneSessionEvent) => {
    if (reading?.id === event.session.id) early.push(event)
    else take(event)
  })
  return {
    ...api,
    onEvent: (listener: (event: AgentEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    snapshot: async () => { const snapshot = await api.snapshot(); return { ...snapshot, sessions: snapshot.sessions.map(whole) } },
    send: async (...args: Parameters<AgentApi['send']>) => whole(await api.send(...args)),
    /** Reads a conversation and follows it until another one is opened. */
    open: read,
  } satisfies AgentApi & { open(id: string): Promise<void> }
}
