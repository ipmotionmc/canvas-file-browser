import type { AgentEvent } from '../src/core/agent.ts'
import { CONFIRM } from '../src/main/media/confirm.ts'

/** Stands in for the person in front of the app: says yes to what the agent is about to generate. */
export function approveGenerations(agent: () => { answer(sessionId: string, requestId: string, answer: { approved: boolean; answers?: Record<string, string[]> }): void }) {
  return (event: AgentEvent) => {
    if (event.type !== 'session') return
    for (const request of event.session.requests ?? [])
      if (request.purpose === 'generation')
        queueMicrotask(() => { try { agent().answer(event.session.id, request.id, { approved: true, answers: { generation: [CONFIRM] } }) } catch { /* Already answered. */ } })
  }
}
