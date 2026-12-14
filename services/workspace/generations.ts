import { pathSql } from './directoryTree'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { taskLimit, type ProjectJob, type MediaState } from '@core/media'
import { encodeSeed, type Seed, type SeedCard } from '@core/seed'
import { jobLimits } from '../../src/main/media/contracts'

// SQLite owns tenant visibility and one-use reservations. Provider IDs and
// credentials stay in the host service. All writes run in Storage transactions.
export function initGenerations(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS generations (
    tenant TEXT NOT NULL, id TEXT PRIMARY KEY, seedEntry TEXT NOT NULL,
    seedId TEXT COLLATE NOCASE NOT NULL, seedText TEXT NOT NULL, createdAt INTEGER NOT NULL,
    state TEXT NOT NULL, phase TEXT NOT NULL, resume INTEGER NOT NULL DEFAULT 0,
    UNIQUE(tenant,seedEntry), UNIQUE(tenant,seedId)
  )`)
}
export const activeStates = "('preparing','submitted','running')"
export interface Reservation {
  id: string
  seedEntry: string
  seedText: string
  createdAt: number
  state: MediaState
  phase: string
  resume: number
}
export class Generations {
  constructor(
    private db: DatabaseSync,
    private tenant: string
  ) {}
  find(entry: string, seedId: string) {
    return this.db
      .prepare('SELECT * FROM generations WHERE tenant=? AND (seedEntry=? OR seedId=?)')
      .get(this.tenant, entry, seedId) as unknown as Reservation | undefined
  }
  get(id: string) {
    const row = this.db.prepare('SELECT * FROM generations WHERE tenant=? AND id=?').get(this.tenant, id)
    if (!row) throw Error('生成任务不存在')
    return row as unknown as Reservation
  }
  describe(entry: string, seed: Seed, card: SeedCard) {
    const row = this.find(entry, seed.seedId)
    if (!row) return
    if (row.seedEntry !== entry || row.seedText !== encodeSeed(seed)) {
      Object.assign(card, { state: 'used', phase: '已使用' })
      return
    }
    Object.assign(card, {
      state: row.state,
      phase: row.phase,
      jobId: row.id,
      createdAt: row.createdAt,
      resume: !!row.resume,
    })
  }
  list(root: string): ProjectJob[] {
    // Join stable entry IDs at read time so moving a seed or renaming its
    // result never points a task at the replacement occupying the old path.
    const start = root + '/',
      end = root + '0'
    const rows = this.db
      .prepare(
        `
      SELECT g.id,g.state,g.phase,g.createdAt,g.resume,
        json_extract(g.seedText,'$.kind') AS kind,json_extract(g.seedText,'$.outputName') AS name,
        ${pathSql('s')} AS seedPath,${pathSql('o')} AS outputPath
      FROM generations g
      LEFT JOIN entries s ON s.tenant=g.tenant AND s.id=g.seedEntry
      LEFT JOIN seed_records r ON r.tenant=g.tenant AND r.id=g.id
      LEFT JOIN entries o ON o.tenant=g.tenant AND o.id=r.outputEntry
      WHERE g.tenant=? AND ((seedPath>=? AND seedPath<?) OR (outputPath>=? AND outputPath<?))
      ORDER BY (g.state IN ${activeStates}) DESC,g.createdAt DESC,g.rowid DESC LIMIT ?
    `
      )
      .all(this.tenant, start, end, start, end, taskLimit)
    const path = (value: unknown) =>
      typeof value === 'string' && value.startsWith(start) ? value : undefined
    return rows.map((row) => {
      const outputPath = path(row.outputPath)
      return {
        id: String(row.id),
        createdAt: Number(row.createdAt),
        kind: row.kind === 'image' ? 'image' : 'video',
        state: row.state as MediaState,
        phase: String(row.phase),
        resume: !!row.resume,
        name: outputPath?.split('/').at(-1) || String(row.name),
        seedPath: path(row.seedPath),
        outputPath,
      }
    })
  }
  capacity() {
    const count = this.db
      .prepare(`SELECT count(*) AS n FROM generations WHERE tenant=? AND state IN ${activeStates}`)
      .get(this.tenant)
    if (Number(count?.n) >= jobLimits.concurrentJobs) throw Error('已有生成任务正在运行，请等待完成')
  }
  reserve(entry: string, seed: Seed) {
    this.capacity()
    const id = randomUUID()
    this.db
      .prepare(
        "INSERT INTO generations(tenant,id,seedEntry,seedId,seedText,createdAt,state,phase) VALUES(?,?,?,?,?,?,'preparing','正在准备生成')"
      )
      .run(this.tenant, id, entry, seed.seedId, encodeSeed(seed), Date.now())
    return id
  }
  set(id: string, state: MediaState, phase: string, resume = false) {
    this.db
      .prepare('UPDATE generations SET state=?,phase=?,resume=? WHERE tenant=? AND id=?')
      .run(state, phase, Number(resume), this.tenant, id)
  }
  unlockDraft(id: string) {
    this.db
      .prepare("DELETE FROM generations WHERE tenant=? AND id=? AND state='preparing'")
      .run(this.tenant, id)
  }
  assertRemovable(path: string) {
    const found = this.db
      .prepare(
        `SELECT ${pathSql('e')} AS path FROM generations g JOIN entries e ON g.tenant=e.tenant AND g.seedEntry=e.id
      WHERE g.tenant=? AND (g.state IN ${activeStates} OR g.resume=1) AND (path=? OR (path>=? AND path<?)) LIMIT 1`
      )
      .get(this.tenant, path, path + '/', path + '0')
    if (found) throw Error('目录中有未完成的生成任务，请先等待生成或恢复查询')
  }
}
