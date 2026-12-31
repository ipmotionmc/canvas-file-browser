import { agentBusy, type AgentSession } from '@core/agent'
import type { GenerationFact } from '@core/replay/generation'
import { agentModelName, mediaModelName } from '@core/usageReports'
import type { UsageReporter } from './reporter'

/** Turns what agents and generation report into counts: a kind, a model and how it ended, nothing they were asked. */
export function countActivity(reporter: Pick<UsageReporter, 'say'>, now = Date.now) {
  const sessions = new Map<string, { status: string; start: 'none' | 'waiting' | 'counted' }>(), jobs = new Map<string, { state: string; began?: number }>()
  return {
    session({ id, provider, status, messages, usedModel, model, error }: AgentSession) {
      const last = sessions.get(id), busy = agentBusy(status)
      // A conversation starts with its first message. The model is only known once the agent answers.
      let start = last?.start ?? 'none'
      if (start === 'none' && busy && messages.filter(message => message.role === 'user').length <= 1) start = 'waiting'
      if (start === 'waiting' && (usedModel || !busy)) {
        reporter.say('chat_start', { agent: provider, model: agentModelName(usedModel ?? model) })
        start = 'counted'
      }
      // Seen for the first time already failed, it did so in an earlier run.
      if (last && last.status !== status && status === 'failed' && error) reporter.say('error', { area: 'agent', kind: provider })
      sessions.set(id, { status, start })
    },
    generation({ jobId, kind, state, recipe }: GenerationFact) {
      const last = jobs.get(jobId)
      if (last?.state === state) return
      const began = state === 'preparing' ? now() : last?.began, model = mediaModelName(recipe?.model)
      jobs.set(jobId, { state, began })
      if (state === 'preparing') reporter.say('generation_start', { kind, model })
      // Interrupted is not an end: the job is looked up again later.
      if (state !== 'succeeded' && state !== 'failed') return
      reporter.say('generation_end', { kind, model, result: state === 'failed' ? 'failed' : 'ok' }, began === undefined ? undefined : (now() - began) / 1000)
      if (state === 'failed') reporter.say('error', { area: 'generation', kind })
    },
  }
}
