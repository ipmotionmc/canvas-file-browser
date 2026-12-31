import type { AgentEvent } from '../src/core/agent.ts'

/** Stands in for the person in front of the app: accepts what the agent is about to generate, unchanged. */
export function approveGenerations(agent: () => { answer(sessionId: string, requestId: string, answer: { approved: boolean }): void }) {
  return (event: AgentEvent) => {
    if (event.type !== 'session') return
    for (const request of event.session.requests ?? [])
      if (request.kind === 'generation')
        queueMicrotask(() => { try { agent().answer(event.session.id, request.id, { approved: true }) } catch { /* Already answered. */ } })
  }
}
