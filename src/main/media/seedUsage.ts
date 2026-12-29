import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { MediaError } from './files'

// A single INSERT arbitrates across desktop processes sharing this profile.
// Keep only identities here. Deleting an output or losing jobs.json must not
// turn a paid submission back into an editable draft.
export class SeedUsage {
  private readonly db: DatabaseSync
  private readonly lookup
  private readonly insert

  constructor(directory: string) {
    this.db = new DatabaseSync(join(directory, 'seed-usage.sqlite'))
    this.db.exec('PRAGMA busy_timeout=1500')
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS uses (seed TEXT PRIMARY KEY COLLATE NOCASE, file TEXT NOT NULL UNIQUE, operation TEXT NOT NULL UNIQUE)'
    )
    this.db.exec('CREATE TABLE IF NOT EXISTS verified_outputs (stamp TEXT PRIMARY KEY, hash TEXT NOT NULL)')
    this.lookup = this.db.prepare('SELECT 1 FROM uses WHERE seed=? OR file=? LIMIT 1')
    this.insert = this.db.prepare('INSERT INTO uses(seed,file,operation) VALUES (?,?,?) ON CONFLICT DO NOTHING')
  }

  verified(stamp:string,hash:string) {
    return !!this.db.prepare('SELECT 1 FROM verified_outputs WHERE stamp=? AND hash=?').get(stamp,hash)
  }
  remember(stamp:string,hash:string) {
    this.db.prepare('INSERT OR REPLACE INTO verified_outputs VALUES (?,?)').run(stamp,hash)
  }

  has(id: string, file: string) {
    return !!this.lookup.get(id, file)
  }

  matches(file: string, operation: string) {
    return !!this.db.prepare('SELECT 1 FROM uses WHERE file=? AND operation=?').get(file, operation)
  }

  claim(id: string, file: string, operation: string) {
    if (!this.insert.run(id, file, operation).changes) throw new MediaError('这个节点已经生成过，请用「重新生成」')
  }

  // Only the owner can roll back, and only before any provider call.
  rollback(operation: string) {
    this.db.prepare('DELETE FROM uses WHERE operation=?').run(operation)
  }

  close() {
    this.db.close()
  }
}
