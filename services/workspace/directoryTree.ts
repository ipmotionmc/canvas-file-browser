import type { DatabaseSync } from 'node:sqlite'
import { CLOUD_ROOT } from '@core/cloud'

// Empty parent is reserved for the account root. Removed subtrees keep their
// old IDs but are unreachable from that root, including via locate(id).
export const removedParent = '/.removed'

// Only use with an internal table alias. Build paths for the few rows selected
// by ID (jobs, conversations, locate), never for the entire directory listing.
export function pathSql(alias: string) {
  return `(WITH RECURSIVE up(parentId,path) AS (
    SELECT ${alias}.parentId, '/' || ${alias}.name
    UNION ALL
    SELECT p.parentId, '/' || p.name || up.path FROM up
    CROSS JOIN entries p ON p.tenant=${alias}.tenant AND p.id=up.parentId
  ) SELECT path FROM up WHERE parentId='')`
}

export function initDirectoryTree(db: DatabaseSync) {
  db.function('name_units', { deterministic: true }, name => String(name).length)
  db.exec('BEGIN IMMEDIATE')
  try {
    const previous = db.prepare('PRAGMA table_info(entries)').all()
    const migrate = previous.some(row => row.name === 'path')
    if (migrate) db.exec('ALTER TABLE entries RENAME TO legacy_entries')
    db.exec(`
      CREATE TABLE IF NOT EXISTS entries (
        tenant TEXT NOT NULL, id TEXT NOT NULL, parentId TEXT NOT NULL, name TEXT NOT NULL,
        nameUnits INTEGER NOT NULL, sortName TEXT GENERATED ALWAYS AS (lower(name)) VIRTUAL,
        kind TEXT NOT NULL, mtime INTEGER NOT NULL, content BLOB, layout TEXT, rev TEXT,
        csv TEXT, csvRev TEXT, original TEXT, childCount INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(tenant,id), UNIQUE(tenant,parentId,name)
      );
      CREATE INDEX IF NOT EXISTS by_listing ON entries(tenant,parentId,kind,sortName,name);
      CREATE INDEX IF NOT EXISTS by_canvas ON entries(tenant,parentId,mtime DESC,sortName,name) WHERE kind='file';
      CREATE INDEX IF NOT EXISTS canvas_seeds ON entries(tenant,parentId) WHERE kind='file' AND substr(sortName,-10)='.seed.json';
      CREATE INDEX IF NOT EXISTS longest_name ON entries(tenant,parentId,nameUnits DESC);
      CREATE TABLE IF NOT EXISTS usage (
        tenant TEXT PRIMARY KEY, items INTEGER NOT NULL, bytes INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS directory_changes (
        tenant TEXT NOT NULL, version INTEGER NOT NULL, changes TEXT NOT NULL,
        PRIMARY KEY(tenant, version)
      );
    `)
    if (!previous.some(row => row.name === 'objectHash') || migrate) {
      db.exec(`
        ALTER TABLE entries ADD COLUMN objectHash TEXT;
        ALTER TABLE entries ADD COLUMN objectSize INTEGER;
        DROP TRIGGER IF EXISTS entry_insert;
        DROP TRIGGER IF EXISTS entry_delete;
        DROP TRIGGER IF EXISTS entry_content;
      `)
    }
    db.exec('CREATE INDEX IF NOT EXISTS media_objects ON entries(tenant,objectHash) WHERE objectHash IS NOT NULL')
    if (migrate) {
      // A missing parent must fail the NOT NULL constraint, never discard a row.
      db.prepare(`INSERT INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime,content,layout,rev,csv,csvRev,original)
        SELECT e.tenant,e.id,
          CASE WHEN e.path=? AND e.parent='' THEN '' WHEN e.parent=? AND e.original IS NOT NULL THEN ?
               ELSE p.id END,
          substr(e.path,length(e.parent)+2),name_units(substr(e.path,length(e.parent)+2)),
          e.kind,e.mtime,e.content,e.layout,e.rev,e.csv,e.csvRev,e.original
        FROM legacy_entries e LEFT JOIN legacy_entries p
        ON p.tenant=e.tenant AND p.path=e.parent AND p.kind='dir'
          AND e.path=e.parent || '/' || substr(e.path,length(e.parent)+2)`)
        .run(CLOUD_ROOT, removedParent, removedParent)
      db.exec(`
        UPDATE entries AS e SET childCount=(SELECT count(*) FROM entries c
          WHERE c.tenant=e.tenant AND c.parentId=e.id) WHERE kind='dir';
        INSERT INTO usage SELECT tenant,count(*),coalesce(sum(length(content)),0)
          + coalesce((SELECT sum(length(content)) FROM seed_refs s WHERE s.tenant=e.tenant),0)
          FROM entries e GROUP BY tenant;
        DROP TABLE legacy_entries;
      `)
    }
    // Counters are maintained by the same transaction as BLOB and tree writes.
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS entry_insert AFTER INSERT ON entries BEGIN
        INSERT INTO usage VALUES(new.tenant,1,coalesce(new.objectSize,length(new.content),0))
          ON CONFLICT(tenant) DO UPDATE SET items=items+1,bytes=bytes+excluded.bytes;
        UPDATE entries SET childCount=childCount+1 WHERE tenant=new.tenant AND id=new.parentId;
      END;
      CREATE TRIGGER IF NOT EXISTS entry_delete AFTER DELETE ON entries BEGIN
        UPDATE usage SET items=items-1,bytes=bytes-coalesce(old.objectSize,length(old.content),0) WHERE tenant=old.tenant;
        UPDATE entries SET childCount=childCount-1 WHERE tenant=old.tenant AND id=old.parentId;
      END;
      CREATE TRIGGER IF NOT EXISTS entry_move AFTER UPDATE OF parentId ON entries WHEN old.parentId<>new.parentId BEGIN
        UPDATE entries SET childCount=childCount-1 WHERE tenant=old.tenant AND id=old.parentId;
        UPDATE entries SET childCount=childCount+1 WHERE tenant=new.tenant AND id=new.parentId;
      END;
      CREATE TRIGGER IF NOT EXISTS entry_content AFTER UPDATE OF content,objectSize ON entries BEGIN
        UPDATE usage SET bytes=bytes+coalesce(new.objectSize,length(new.content),0)-coalesce(old.objectSize,length(old.content),0)
          WHERE tenant=new.tenant;
      END;
      CREATE TRIGGER IF NOT EXISTS ref_insert AFTER INSERT ON seed_refs BEGIN
        UPDATE usage SET bytes=bytes+length(new.content) WHERE tenant=new.tenant;
      END;
      COMMIT;
    `)
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

// A move never rewrites descendants. Check path limits by walking only
// directories and looking up their longest direct child with an index.
export function checkSubtree(db: DatabaseSync, tenant: string, id: string, to: string) {
  const overflow = db.prepare(`WITH RECURSIVE dirs(id,depth,units) AS (
    SELECT ?,?,?
    UNION ALL SELECT e.id,d.depth+1,d.units+1+e.nameUnits FROM dirs d
      CROSS JOIN entries e ON e.tenant=? AND e.parentId=d.id AND e.kind='dir'
  ) SELECT 1 FROM dirs d WHERE EXISTS (
    SELECT 1 FROM entries c WHERE c.tenant=? AND c.parentId=d.id
      AND c.nameUnits > CASE WHEN d.depth>=96 THEN -1 ELSE 4095-d.units END
  ) LIMIT 1`).get(id, to.split('/').length, to.length, tenant, tenant)
  if (overflow) throw Error('路径超出工作区')
}
