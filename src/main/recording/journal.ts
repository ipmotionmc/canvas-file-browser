import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { mkdirSync, promises as fs } from 'node:fs'
import { MediaStore } from './mediaStore'
import { MAX_HISTORY_BYTES, mediaPath } from '@core/replay/limits'
import {
  createReplayState,
  parseReplay,
  recommendPresentation,
  verifyResources,
  type Operation,
  type ReplayResource,
  type ReplayState,
} from '@core/operations'
import type { HistoryItem, ProjectHistory } from '@core/replay/history'

/** Desktop-only repository. Never open a database supplied by an untrusted project. */
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const key = (path: string) => hash(resolve(path))
export interface JournalSink {
  media?: MediaStore
  baseline(state: ReplayState, resources: Record<string, ReplayResource>): void
  append(op: Operation, resources: Record<string, ReplayResource>): void
  flush(incomplete: boolean): void
}

export class ReplayJournal {
  private db: DatabaseSync
  private stores = new Map<string, MediaStore>()
  constructor(
    private directory: string,
    private limit = 40,
    private budget = MAX_HISTORY_BYTES
  ) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(directory, 'history.sqlite'))
    this.db.exec(`
      PRAGMA trusted_schema=OFF;
      PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS paused(project TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS pending_jobs(job TEXT PRIMARY KEY, project TEXT, started INTEGER);
      CREATE TABLE IF NOT EXISTS takes(
        id TEXT PRIMARY KEY, project TEXT, title TEXT, started INTEGER, duration REAL DEFAULT 0,
        operations INTEGER DEFAULT 0, messages INTEGER DEFAULT 0, generations INTEGER DEFAULT 0, incomplete INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS recent ON takes(project,started DESC);
      CREATE TABLE IF NOT EXISTS chunks(
        take TEXT REFERENCES takes(id) ON DELETE CASCADE, seq INTEGER, data TEXT, n INTEGER, PRIMARY KEY(take,seq));
      CREATE TABLE IF NOT EXISTS blobs(
        project TEXT, hash TEXT, mime TEXT, encoding TEXT, bytes BLOB, PRIMARY KEY(project,hash));
      CREATE TABLE IF NOT EXISTS assets(
        take TEXT REFERENCES takes(id) ON DELETE CASCADE, hash TEXT, PRIMARY KEY(take,hash));
    `)
    this.db.prepare('DELETE FROM pending_jobs WHERE started < ?').run(Date.now() - 30 * 86400000)
  }
  // Polling can resume before the originating tab opens. Keep only opaque local
  // routing keys, never the provider's task handle or a user-supplied root path.
  rememberJob(id: string, root: string) {
    this.db.prepare('INSERT OR IGNORE INTO pending_jobs VALUES(?,?,?)').run(hash(id), key(root), Date.now())
  }
  forgetJob(id: string) {
    this.db.prepare('DELETE FROM pending_jobs WHERE job=?').run(hash(id))
  }
  jobProject(id: string, cwd: string) {
    const owner = this.db.prepare('SELECT project FROM pending_jobs WHERE job=?').get(hash(id))
    for (let path = resolve(cwd); ; path = dirname(path)) {
      if (owner ? owner.project === key(path) : !this.enabled(path)) return path
      if (dirname(path) === path) return undefined
    }
  }
  enabled(root: string) {
    return !this.db.prepare('SELECT 1 FROM paused WHERE project=?').get(key(root))
  }
  setEnabled(root: string, value: boolean) {
    this.db
      .prepare(value ? 'DELETE FROM paused WHERE project=?' : 'INSERT OR IGNORE INTO paused VALUES(?)')
      .run(key(root))
  }
  private size(project: string) {
    return Number(
      this.db
        .prepare(
          `SELECT
      coalesce((SELECT sum(CASE WHEN encoding='external' THEN CAST(bytes AS INTEGER) ELSE length(bytes) END) FROM blobs WHERE project=?),0) +
      coalesce((SELECT sum(n) FROM chunks JOIN takes ON takes.id=chunks.take WHERE project=?),0) AS size`
        )
        .get(project, project)!.size
    )
  }
  private run<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = write()
      this.db.exec('COMMIT')
      return out
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  private collect(project: string) {
    this.db
      .prepare(
        `DELETE FROM blobs WHERE project=? AND NOT EXISTS
      (SELECT 1 FROM assets a JOIN takes t ON a.take=t.id WHERE t.project=? AND a.hash=blobs.hash)`
      )
      .run(project, project)
  }
  private store(project: string) {
    let store = this.stores.get(project)
    if (!store) {
      store = new MediaStore(join(this.directory, 'media', project))
      this.stores.set(project, store)
    }
    return store
  }
  // A session can only ask for media already indexed in this project's take.
  asset(root: string, take: string, sha256: string) {
    if (!/^[0-9a-f]{64}$/.test(sha256)) return
    const project = key(root)
    const row = this.db
      .prepare(
        `SELECT b.mime,b.bytes FROM blobs b JOIN assets a ON b.hash=a.hash
          JOIN takes t ON t.id=a.take AND t.project=b.project
          WHERE b.project=? AND a.take=? AND b.hash=? AND b.encoding='external'`
      )
      .get(project, take, 'sha256:' + sha256)
    if (!row) return
    const mime = String(row.mime)
    return {
      path: join(this.store(project).directory, mediaPath({ sha256, mime })),
      mime,
      size: Number(row.bytes),
    }
  }
  // Only after commit, and while the project is idle. Includes abandoned
  // snapshots where no event was ever written, and files left by a crash.
  async sweep(root: string, busy: () => boolean) {
    const project = key(root)
    const dir = join(this.store(project).directory, 'replay-media')
    const entries = await fs.readdir(dir).catch(() => [])
    if (!entries.length || busy()) return
    const keep = new Set(
      this.db
        .prepare("SELECT hash,mime FROM blobs WHERE project=? AND encoding='external'")
        .all(project)
        .map((row) => basename(mediaPath({ sha256: String(row.hash).slice(7), mime: String(row.mime) })))
    )
    for (const name of entries) {
      if (busy()) break
      if (!keep.has(name)) await fs.unlink(join(dir, name)).catch(() => {})
    }
  }
  clear(root: string) {
    const project = key(root)
    this.run(() => {
      this.db.prepare('DELETE FROM takes WHERE project=?').run(project)
      this.db.prepare('DELETE FROM pending_jobs WHERE project=?').run(project)
      this.collect(project)
    })
  }
  open(root: string, title: string): JournalSink {
    const project = key(root),
      id = 'auto-' + randomUUID(),
      started = Date.now()
    let pending: Operation[] = [],
      bytes = 0,
      last = 0,
      first = true,
      flagged = false
    let baseline: string | undefined
    const jobs = new Set<string>()
    const assets = new Map<string, ReplayResource>()
    const flush = (incomplete: boolean) => {
      if (!pending.length && (!incomplete || flagged || first)) return
      const data = JSON.stringify(pending)
      this.run(() => {
        if (first)
          this.db
            .prepare('INSERT INTO takes(id,project,title,started) VALUES (?,?,?,?)')
            .run(id, project, title.slice(0, 160), started)
        if (baseline)
          this.db
            .prepare('INSERT INTO chunks VALUES (?,?,?,?)')
            .run(id, 0, baseline, Buffer.byteLength(baseline))
        if (pending.length) {
          const end = pending.at(-1)!
          if (pending[0].sequence !== last + 1) throw Error('创作记录序号不连续')
          this.db
            .prepare('INSERT INTO chunks VALUES (?,?,?,?)')
            .run(id, last + 1, data, Buffer.byteLength(data))
          for (const r of assets.values()) {
            this.db
              .prepare(
                `INSERT INTO blobs VALUES(?,?,?,?,?)
                ON CONFLICT(project,hash) DO UPDATE SET mime=excluded.mime,encoding=excluded.encoding,bytes=excluded.bytes
                WHERE blobs.encoding!='external' AND excluded.encoding='external'`
              )
              .run(
                project,
                r.id,
                r.mime,
                r.encoding,
                r.encoding === 'external' ? r.size : Buffer.from(r.data, r.encoding)
              )
            this.db.prepare('INSERT OR IGNORE INTO assets VALUES(?,?)').run(id, r.id)
          }
          this.db
            .prepare('UPDATE takes SET duration=?,operations=?,messages=messages+?,generations=? WHERE id=?')
            .run(
              end.at,
              end.sequence,
              pending.filter((o) => o.type === 'message.created').length,
              jobs.size,
              id
            )
        }
        if (incomplete) this.db.prepare('UPDATE takes SET incomplete=1 WHERE id=?').run(id)
        if (first || assets.size || bytes > 0) {
          const dropped = this.db
            .prepare(
              'DELETE FROM takes WHERE id IN (SELECT id FROM takes WHERE project=? ORDER BY started DESC,rowid DESC LIMIT -1 OFFSET ?)'
            )
            .run(project, this.limit)
          if (dropped.changes) this.collect(project)
          while (this.size(project) > this.budget) {
            const result = this.db
              .prepare(
                'DELETE FROM takes WHERE id=(SELECT id FROM takes WHERE project=? AND id<>? ORDER BY started,rowid LIMIT 1)'
              )
              .run(project, id)
            if (!result.changes) throw Error('单段创作记录超出存储限制')
            this.collect(project)
          }
        }
      })
      baseline = undefined
      first = false
      flagged ||= incomplete
      last = pending.at(-1)?.sequence ?? last
      pending = []
      bytes = 0
      assets.clear()
    }
    return {
      media: this.store(project),
      // Sequence zero belongs to the project as it was opened, not to the
      // creative actions. Commit its manifest and bytes with the first event.
      baseline: (state, resources) => {
        if (!first || pending.length || baseline) throw Error('重复的初始快照')
        baseline = JSON.stringify(state)
        for (const resource of Object.values(resources)) assets.set(resource.id, resource)
      },
      append: (op, resources) => {
        if (op.type === 'fs.committed')
          for (const c of op.data.changes)
            if (c.type === 'file.written' && !c.unavailable) assets.set(c.resourceId, resources[c.resourceId])
        if (op.type === 'generation.updated') jobs.add(op.data.jobId)
        pending.push(op)
        bytes += JSON.stringify(op).length
        if (pending.length >= 128 || bytes > 256 * 1024) flush(false)
      },
      flush,
    }
  }
  list(root: string): ProjectHistory {
    const project = key(root)
    const rows = this.db
      .prepare(
        'SELECT id,title,started,duration,operations,messages,generations,incomplete FROM takes WHERE project=? ORDER BY started DESC,rowid DESC'
      )
      .all(project)
    return {
      project: basename(root),
      enabled: this.enabled(root),
      bytes: this.size(project),
      items: rows.map((row) => ({ ...row, incomplete: !!row.incomplete })) as HistoryItem[],
    }
  }
  mediaDirectory(root: string) {
    return this.store(key(root)).directory
  }
  async load(root: string, id: string, count?: number) {
    const project = key(root)
    const meta = this.db.prepare('SELECT * FROM takes WHERE id=? AND project=?').get(id, project)
    if (!meta) throw Error('当前项目没有这段历史')
    const start = this.db.prepare('SELECT data FROM chunks WHERE take=? AND seq=0').get(id)
    const operations: Operation[] = this.db
      .prepare('SELECT data FROM chunks WHERE take=? AND seq>0 ORDER BY seq')
      .all(id)
      .flatMap((row) => JSON.parse(String(row.data)))
    const initial: ReplayState = start ? JSON.parse(String(start.data)) : createReplayState(basename(root))
    // Export the prefix visible when the viewer opened. A live session may
    // have appended private files or messages during playback.
    if (count !== undefined) {
      if (!Number.isSafeInteger(count) || count <= 0 || count > operations.length)
        throw Error('无效的回放范围')
      operations.length = count
    }
    const needed = new Set(Object.values(initial.versions).map((v) => v.resourceId))
    for (const op of operations)
      if (op.type === 'fs.committed')
        for (const c of op.data.changes) if (c.type === 'file.written') needed.add(c.resourceId)
    const resources: Record<string, ReplayResource> = {}
    for (const r of this.db
      .prepare('SELECT b.* FROM blobs b JOIN assets a ON a.hash=b.hash WHERE project=? AND take=?')
      .all(project, id)) {
      const hash = String(r.hash)
      if (!needed.has(hash)) continue
      const encoding = r.encoding as ReplayResource['encoding']
      const bytes = encoding === 'external' ? undefined : Buffer.from(r.bytes as Uint8Array)
      resources[hash] = {
        id: hash,
        sha256: hash.slice(7),
        mime: String(r.mime),
        size: bytes?.length ?? Number(r.bytes),
        encoding,
        data: encoding === 'external' ? '' : bytes!.toString(encoding),
      }
    }
    const sourceDuration = Math.max(1, operations.at(-1)?.at ?? Number(meta.duration))
    const result = parseReplay(
      {
        format: 'canvas-replay',
        version: 1,
        id,
        title: meta.title,
        description: meta.incomplete ? '部分文件未保存，保留可回放的操作。' : '本机项目创作历史',
        sourceDuration,
        operations,
        resources,
        initial,
        presentation: { segments: recommendPresentation(operations, sourceDuration) },
      },
      { allowExternal: true }
    )
    await verifyResources(result.resources, async (resource) => {
      const asset = this.asset(root, id, resource.sha256)
      const stat = asset && (await fs.lstat(asset.path).catch(() => null))
      if (!stat?.isFile() || stat.size !== resource.size) throw Error('本机回放素材缺失 ' + resource.sha256)
    })
    return result
  }
  close() {
    this.db.close()
  }
}
