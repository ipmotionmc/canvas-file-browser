import { agentBusy, type AgentSession } from '@core/agent'
import type { GenerationFact } from '@core/replay/generation'
import type { LogStore } from './logStore'

/** What agents and generation did, by state and time. Never the words of a conversation, a title or a prompt. */
export function logActivity(log: Pick<LogStore, 'write'>, now = Date.now) {
  const sessions = new Map<string, { status: string; began?: number }>(), jobs = new Map<string, string>()
  return {
    session(session: AgentSession) {
      const { id, status } = session, last = sessions.get(id)
      if (last?.status === status) return
      const began = agentBusy(status) ? last?.began ?? now() : undefined
      sessions.set(id, { status, began })
      const failed = status === 'failed'
      log.write(failed ? 'warn' : 'info', 'agent', status, {
        session: id.slice(0, 8), provider: session.provider, model: session.usedModel ?? session.model, messages: session.messages.length,
        ...(!agentBusy(status) && last?.began && { seconds: Math.round((now() - last.began) / 1000) }),
        ...(failed && { error: session.error?.slice(0, 600) }),
      })
    },
    generation({ jobId, kind, state, phase, recipe }: GenerationFact) {
      if (jobs.get(jobId) === state) return
      jobs.set(jobId, state)
      const failed = state === 'failed' || state === 'interrupted'
      log.write(failed ? 'warn' : 'info', 'media', state, { job: jobId.slice(0, 8), kind, model: recipe?.model, ...(failed && { phase }) })
    },
  }
}
