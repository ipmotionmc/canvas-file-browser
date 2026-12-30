import type { AgentInstallation, AgentSession, AgentSink } from '@core/agent'
import type { MediaKind } from '@core/mediaModels'
import { mediaModel } from '@core/mediaModels'
import { dayOf, type AccountUsage, type ContextUse, type MadeRow, type UsageReport } from '@core/usage'
import type { Broadcast, Registry } from '../host'
import { pathWithin } from '../pathWithin'
import { Accounts } from './accounts'
import { TurnMeter, UsageStore } from './store'

interface Options {
  directory: string
  broadcast: Broadcast
  sessions: () => AgentSession[]
  installed: () => AgentInstallation[]
  produced: () => Iterable<{ kind: MediaKind; model: string; at: number; cwd: string; session: string }>
  root: () => string | null
  ask?: (cli: AgentInstallation) => Promise<AccountUsage>
}

/** What was used here comes first. What is left of an account is asked from its CLI. */
export class UsageService {
  private store: UsageStore
  private accounts: Accounts
  private timer?: NodeJS.Timeout
  constructor(private options: Options) {
    this.store = new UsageStore(options.directory)
    this.accounts = new Accounts(options.installed, (all) => options.broadcast('usage:accounts', all), options.ask)
  }
  register({ handle }: Registry) {
    handle('usage:read', () => this.report())
    handle('usage:accounts', (_, fresh?: boolean) => this.accounts.read(fresh === true))
  }
  meter(turn: string, session: AgentSession): Pick<AgentSink, 'usage' | 'account' | 'context'> {
    const meter = new TurnMeter(this.store, turn, () => ({ source: session.provider, session: session.id, project: session.projectRoot ?? session.cwd, title: session.title }))
    return {
      // Counting must never stop the work that is counted.
      usage: (update) => { try { meter.report(update); this.changed(); if (session.provider === 'claude') void this.accounts.read(false, 'claude') } catch (error) { console.warn('Unable to save usage', error) } },
      context: (use, settled) => { try { this.context(session.id, use, settled); this.changed() } catch (error) { console.warn('Unable to save usage', error) } },
      account: (usage) => this.accounts.update(usage),
    }
  }
  /** Details a conversation from before they were kept does not have yet. */
  context(session: string, use: ContextUse, settled = false) {
    const old = this.held(session)
    if (old && !settled && use.window > old.window && use.model === old.model && use.limit === old.limit) use = { ...use, window: old.window, compactAt: old.compactAt }
    if (old?.full && !use.full && use.model === old.model) use = { ...use, full: old.full }
    this.store.context(session, use); this.changed()
  }
  lists(session: string) { return this.store.lists(session) }
  held(session: string): ContextUse | undefined { return this.store.contexts()[session] }
  /** Two months, which covers every range on offer. */
  report(now = Date.now()): UsageReport {
    const since = now - 62 * 86_400_000, sessions = new Map(this.options.sessions().map((s) => [s.id, s]))
    const rows = this.store.rows(since).map((r) => ({ ...r, title: sessions.get(r.session)?.title ?? r.title }))
    const roots = [...new Set([this.options.root(), ...[...sessions.values()].map((s) => s.projectRoot)].filter((r): r is string => !!r))].sort((a, b) => b.length - a.length)
    const made = new Map<string, MadeRow>()
    for (const job of this.options.produced()) {
      if (job.at < since) continue
      const session = sessions.get(job.session), project = session?.projectRoot ?? roots.find((r) => pathWithin(r, job.cwd)) ?? job.cwd
      const row = { day: dayOf(job.at), kind: job.kind, model: mediaModel(job.model)?.label ?? job.model, project, session: session?.id ?? 'canvas:' + project, title: session?.title ?? '在画布上生成' }
      const key = JSON.stringify(row), old = made.get(key)
      made.set(key, { ...row, count: (old?.count ?? 0) + 1 })
    }
    return { rows, made: [...made.values()], context: this.store.contexts() }
  }
  /** A turn reports after every call. The interface needs that about once a second. */
  private changed() {
    this.timer ??= setTimeout(() => { this.timer = undefined; this.options.broadcast('usage:changed') }, 1000)
  }
  close() { clearTimeout(this.timer); this.store.close() }
}
