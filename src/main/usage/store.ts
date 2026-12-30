import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { addTokens, dayOf, noTokens, tokensSince, type ContextLists, type ContextUse, type ModelTokens, type UsageRow, type UsageSource, type UsageUpdate } from '@core/usage'

export interface UsageOwner { source: UsageSource; session: string; project: string; title: string }

/** One row per turn and model, on this computer only. No prompts, no answers and no account details. */
export class UsageStore {
  private readonly db: DatabaseSync
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(directory, 'usage.sqlite'))
    this.db.exec(`PRAGMA busy_timeout=1500;
      CREATE TABLE IF NOT EXISTS turns (turn TEXT NOT NULL, model TEXT NOT NULL, source TEXT NOT NULL, session TEXT NOT NULL, project TEXT NOT NULL, title TEXT NOT NULL,
        at INTEGER NOT NULL, input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL, PRIMARY KEY (turn, model)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS turns_at ON turns (at);
      CREATE TABLE IF NOT EXISTS contexts (session TEXT PRIMARY KEY, used INTEGER NOT NULL, size INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS context_details (session TEXT PRIMARY KEY, detail TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS context_lists (session TEXT PRIMARY KEY, lists TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS threads (thread TEXT PRIMARY KEY, totals TEXT NOT NULL) WITHOUT ROWID;`)
  }
  save(turn: string, at: number, owner: UsageOwner, models: ModelTokens, context?: ContextUse) {
    const put = this.db.prepare('INSERT OR REPLACE INTO turns VALUES (?,?,?,?,?,?,?,?,?,?)')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('DELETE FROM turns WHERE turn=?').run(turn)
      for (const [model, t] of Object.entries(models)) put.run(turn, model, owner.source, owner.session, owner.project, owner.title, at, Math.round(t.input), Math.round(t.cached), Math.round(t.output))
      if (context && context.window > 0) this.db.prepare('INSERT OR REPLACE INTO contexts VALUES (?,?,?)').run(owner.session, Math.round(context.used), Math.round(context.window))
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  /** How full a conversation is, between the reports of its turn. The details have a table of their own, so an earlier version can still write the other. */
  context(session: string, { used, window, lists, ...detail }: ContextUse) {
    this.db.prepare('INSERT OR REPLACE INTO contexts VALUES (?,?,?)').run(session, Math.round(used), Math.round(window))
    this.db.prepare('INSERT OR REPLACE INTO context_details VALUES (?,?)').run(session, JSON.stringify(detail))
    if (lists) this.db.prepare('INSERT OR REPLACE INTO context_lists VALUES (?,?)').run(session, JSON.stringify(lists))
  }
  lists(session: string): ContextLists | undefined {
    const row = this.db.prepare('SELECT lists FROM context_lists WHERE session=?').get(session)
    try { return row && JSON.parse(String(row.lists)) } catch { return undefined }
  }
  totals(thread: string): ModelTokens | undefined {
    const row = this.db.prepare('SELECT totals FROM threads WHERE thread=?').get(thread)
    try { return row && JSON.parse(String(row.totals)) } catch { return undefined }
  }
  remember(thread: string, totals: ModelTokens) { this.db.prepare('INSERT OR REPLACE INTO threads VALUES (?,?)').run(thread, JSON.stringify(totals)) }
  rows(since: number): UsageRow[] {
    const rows = new Map<string, UsageRow>()
    for (const r of this.db.prepare('SELECT * FROM turns WHERE at>=? ORDER BY at').all(since) as unknown as (Omit<UsageRow, 'day'> & { at: number })[]) {
      const day = dayOf(r.at), key = JSON.stringify([day, r.source, r.model, r.session]), old = rows.get(key) ?? noTokens()
      rows.set(key, { day, source: r.source, model: r.model, project: r.project, session: r.session, title: r.title, ...addTokens(old, r) })
    }
    return [...rows.values()]
  }
  contexts(): Record<string, ContextUse> {
    return Object.fromEntries(this.db.prepare('SELECT * FROM contexts LEFT JOIN context_details USING (session)').all().map((r) => {
      let detail = {}
      try { detail = JSON.parse(String(r.detail ?? '{}')) } catch { /* The total is still right. */ }
      return [r.session, { ...detail, used: Number(r.used), window: Number(r.size) }]
    }))
  }
  close() { this.db.close() }
}

/** Turns what one runner reports into what this turn used. */
export class TurnMeter {
  private base?: ModelTokens
  private before: ModelTokens = {}
  private readonly at = Date.now()
  constructor(private store: UsageStore, private turn: string, private owner: () => UsageOwner) {}
  report(update: UsageUpdate) {
    this.store.save(this.turn, this.at, this.owner(), update.thread === undefined ? update.models : this.grown(update), update.context)
  }
  /**
   * A resumed conversation reports its earlier turns as well. They were counted when they ran, or happened before
   * anything was counted. Then only what the provider says about this turn is known.
   */
  private grown({ models, thread, from, turn }: Extract<UsageUpdate, { thread: string }>) {
    if (!this.base) {
      this.base = from ? this.store.totals(from) : {}
      if (!this.base) { this.base = models; this.before = turn }
    }
    const result = tokensSince(models, this.base)
    for (const [model, t] of Object.entries(this.before)) result[model] = addTokens(result[model] ?? noTokens(), t)
    this.store.remember(thread, models)
    return result
  }
}
