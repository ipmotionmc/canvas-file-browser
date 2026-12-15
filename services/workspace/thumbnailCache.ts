import { DatabaseSync } from 'node:sqlite'

// Independent of workspace transactions, user quotas and directory versions.
// Recency lives in a small index so touching a hot key never rewrites its JPEG.
export class ThumbnailCache {
  private db: DatabaseSync
  private bytes: number
  private count: number
  private clock: number
  private touches = new Map<string, number>()

  constructor(file: string, private budget = 256 * 1024 ** 2) {
    const db = this.db = new DatabaseSync(file)
    try {
      db.exec(`PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS previews (key TEXT PRIMARY KEY, data BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS recency (
          key TEXT PRIMARY KEY REFERENCES previews(key) ON DELETE CASCADE, used INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS by_age ON recency(used);`)
      const stats = db.prepare(`SELECT count(*) AS n,sum(length(data)) AS bytes,
        (SELECT max(used) FROM recency) AS age FROM previews`).get()!
      this.bytes = Number(stats.bytes)
      this.count = Number(stats.n)
      this.clock = Number(stats.age)
      this.write([])
    } catch (error) {
      db.close()
      throw error
    }
  }

  get(key: string) {
    const row = this.db.prepare('SELECT data FROM previews WHERE key=?').get(key)
    if (!row) return null
    this.touches.set(key, ++this.clock)
    if (this.touches.size >= 128) this.write([])
    return row.data as Uint8Array
  }

  write(items: { key: string; data: Uint8Array }[]) {
    const db = this.db
    let bytes = this.bytes, count = this.count
    db.exec('BEGIN')
    try {
      const touch = db.prepare('UPDATE recency SET used=? WHERE key=?')
      for (const [key, age] of this.touches) touch.run(age, key)
      const insert = db.prepare('INSERT OR IGNORE INTO previews VALUES(?,?)')
      const mark = db.prepare('INSERT INTO recency VALUES(?,?)')
      for (const { key, data } of items) {
        if (data.length > this.budget || !insert.run(key, data).changes) continue
        mark.run(key, ++this.clock)
        bytes += data.length
        count++
      }
      if (bytes > this.budget || count > 12000) {
        const remove = db.prepare(`DELETE FROM previews WHERE key IN
          (SELECT key FROM recency ORDER BY used LIMIT ?) RETURNING length(data) AS size`)
        while (count > 1 && (bytes > this.budget * .9 || count > 11000)) {
          const rows = remove.all(Math.max(1, Math.min(32, Math.floor(count / 20))))
          if (!rows.length) break
          for (const row of rows) bytes -= Number(row.size)
          count -= rows.length
        }
      }
      db.exec('COMMIT')
      this.bytes = bytes
      this.count = count
      this.touches.clear()
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    try { if (this.touches.size) this.write([]) }
    finally { this.db.close() }
  }
}
