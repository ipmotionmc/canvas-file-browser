import type { AgentEvent, AgentQuestion } from '../src/core/agent.ts'

/** The recommended option of a step, or its first. */
const pick = (q: AgentQuestion) => { const o = q.options?.find(o => o.recommended) ?? q.options?.[0]; return o ? [o.value ?? o.label] : ['好'] }

/** Stands in for the person in front of the app: takes the suggested answer at each step before a generation, so it goes ahead. */
export function approveGenerations(agent: () => { answer(sessionId: string, requestId: string, answer: { approved: boolean; answers?: Record<string, string[]> }): void }) {
  return (event: AgentEvent) => {
    if (event.type !== 'session') return
    for (const request of event.session.requests ?? [])
      if (request.purpose === 'generation')
        queueMicrotask(() => { try { agent().answer(event.session.id, request.id, { approved: true, answers: Object.fromEntries((request.questions ?? []).map(q => [q.id, pick(q)])) }) } catch { /* Already answered. */ } })
  }
}
