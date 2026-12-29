import { searchDocuments, type Recipe } from '@core/projectSearch'
import type { SearchSource } from '@core/searchIndex'
import { objectKey, type MediaObjects } from './objects'
import { buffer } from 'node:stream/consumers'
import { bucketSize, keepDirsMax, overviewThreshold } from '@core/canvasDirectory'
import { canvasBuckets } from './canvasIndex'
import { checkSubtree, initDirectoryTree, pathSql, removedParent } from './directoryTree'
import type { CreativeRun } from '@core/creative'
import { Generations, initGenerations } from './generations'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import {
  seedSchema,
  draftContent,
  seedCard,
  generationRefs,
  invalidSeed,
  seedName,
  seedSuffix,
  encodeSeed,
  parseSeed,
  isSeed,
  seedLimit,
  type Seed,
  type Provenance,
} from '@core/seed'
import { patchCsv, type CsvEdit } from '@core/csvEdit'
import { createHash, randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import { CLOUD_ROOT, MAX_UPLOAD, cloudUrl, type CloudApi, type DirectoryCursor, type DirectoryPage } from '@core/cloud'
import { entryRevision, fileTypeOf, type DirectorySnapshot, type Entry, type MoveResult } from '@core/types'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
import { applyPatch, isPatch } from '@core/layoutPatch'
import { parseDirectoryLayout, type LayoutWrite, type LayoutSaveResult } from '@core/directoryLayout'
import {
  parseCsv,
  csvDelimiter,
  parseCsvSchema,
  isCsv,
  isImageReference,
  type CsvSchema,
  type CsvSchemaResult,
} from '@core/csvTable'
import { decodeText } from '@core/textEncoding'

export function openStore(file: string) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS notes(tenant TEXT, entry TEXT, time INTEGER, text TEXT);
    CREATE INDEX IF NOT EXISTS by_entry ON notes(tenant,entry,time);
    CREATE TABLE IF NOT EXISTS conversation_messages (
      seq INTEGER PRIMARY KEY, tenant TEXT NOT NULL, thread TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS creative_runs(
      tenant TEXT NOT NULL, thread TEXT NOT NULL, request TEXT NOT NULL, seq INTEGER NOT NULL UNIQUE, data TEXT NOT NULL,
      PRIMARY KEY(tenant,request)
    );
    CREATE INDEX IF NOT EXISTS by_thread ON conversation_messages(tenant,thread,seq);
    CREATE TABLE IF NOT EXISTS seed_records (
      tenant TEXT NOT NULL, id TEXT NOT NULL, seedEntry TEXT NOT NULL, seedText TEXT NOT NULL,
      outputEntry TEXT NOT NULL, hash TEXT NOT NULL, record TEXT NOT NULL,
      PRIMARY KEY(tenant,id), UNIQUE(tenant,seedEntry,hash)
    );
    CREATE INDEX IF NOT EXISTS by_seed_uuid ON seed_records(tenant,json_extract(seedText,'$.seedId') COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS by_result ON seed_records(tenant,hash);
    CREATE INDEX IF NOT EXISTS by_output ON seed_records(tenant,outputEntry);
    CREATE TABLE IF NOT EXISTS seed_refs (tenant TEXT NOT NULL,hash TEXT NOT NULL,content BLOB NOT NULL,PRIMARY KEY(tenant,hash));
    CREATE TABLE IF NOT EXISTS versions(tenant TEXT PRIMARY KEY, n INTEGER NOT NULL);
  `)
  // The first message owns the stable directory ID. Older threads belong to the account root.
  if (!db.prepare('PRAGMA table_info(conversation_messages)').all().some(column => column.name === 'project'))
    db.exec('ALTER TABLE conversation_messages ADD COLUMN project TEXT')
  try {
    initDirectoryTree(db)
  } catch (error) {
    db.close()
    throw error
  }
  initGenerations(db)
  return db
}

function validName(value: string) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 255 ||
    /^[.]/.test(value) ||
    /[\\/\x00-\x1f]/.test(value) ||
    value === 'layout.json'
  )
    throw Error('名称无效或已保留')
  return value
}
function validPath(value: string) {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    value.split('/').length > 96 ||
    !(value === CLOUD_ROOT || value.startsWith(CLOUD_ROOT + '/'))
  )
    throw Error('路径超出工作区')
  value.split('/').slice(2).forEach(validName)
  return value
}
const columns = 'SELECT id,name,kind,mtime,coalesce(objectSize,length(content),0) AS size,childCount'
const byId = columns + `, ${pathSql('e')} AS path FROM entries e WHERE tenant=? AND id=?`
const listing = columns + `, csvRev,
  (SELECT json_extract(record,'$.seed.references') FROM seed_records
    WHERE tenant=e.tenant AND outputEntry=e.id ORDER BY rowid DESC LIMIT 1) AS refs
  FROM entries e WHERE tenant=? AND parentId=?`
// Same order as the listing SELECT. Avoid allocating a dictionary per column
// and repeating the parent path for each row returned by SQLite.
type ListingRow = [id: string, name: string, kind: Entry['kind'], mtime: number, size: number, children: number, csvRev: string | null, refs: string | null]
const order = ' ORDER BY kind,sortName,name'
function entry(row: Record<string, unknown>): Entry {
  const path = String(row.path)
  const name = posix.basename(path)
  const kind = row.kind === 'dir' ? 'dir' : 'file'
  return {
    id: String(row.id),
    path,
    name,
    kind,
    mtime: Number(row.mtime),
    size: Number(row.size),
    childCount: kind === 'dir' ? Number(row.childCount ?? 0) : undefined,
    fileType: kind === 'file' ? fileTypeOf(name) : undefined,
  }
}
export class Storage implements CloudApi {
  private generations: Generations
  constructor(
    private db: DatabaseSync,
    private tenant: string,
    private objects?: MediaObjects
  ) {
    this.generations = new Generations(db, tenant)
    if (db.prepare("SELECT 1 FROM entries WHERE tenant=? AND parentId=''").get(tenant)) return
    db.prepare(`INSERT OR IGNORE INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime)
      VALUES(?,?,'',?,?,'dir',?)`).run(tenant, randomUUID(), CLOUD_ROOT.slice(1), CLOUD_ROOT.length - 1, Date.now())
  }
  // A stream or branch reuses these fixed statements across every page/level.
  // No user-supplied identifiers are interpolated into the cache keys.
  private queries = new Map<string, StatementSync>()
  private query(sql: string) {
    let query = this.queries.get(sql)
    if (!query) {
      query = this.db.prepare(sql)
      this.queries.set(sql, query)
    }
    return query
  }
  private changed = new Set<string>()
  private changedEntry(path: string) {
    const dir = posix.dirname(path)
    this.changed.add(dir)
    // The grandparent listing also exposes the directory's child count.
    if (dir !== CLOUD_ROOT) this.changed.add(posix.dirname(dir))
  }
  private transaction<T>(action: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    this.changed.clear()
    try {
      const result = action()
      this.db
        .prepare('INSERT INTO versions VALUES(?,1) ON CONFLICT(tenant) DO UPDATE SET n=n+1')
        .run(this.tenant)
      const version = this.version()
      // Unscoped changes (e.g. a shared seed reservation) invalidate all views.
      const paths = this.changed.size && this.changed.size <= 128 ? [...this.changed] : null
      this.db.prepare('INSERT INTO directory_changes VALUES(?,?,?)')
        .run(this.tenant, version, JSON.stringify(paths))
      this.db.prepare('DELETE FROM directory_changes WHERE tenant=? AND version<=?')
        .run(this.tenant, version - 128)
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  // Conversations belong to the account. Browsing or moving a directory never changes the thread.
  conversations() {
    return this.db
      .prepare(
        `
      SELECT first.thread AS id, ${pathSql('folder')} AS projectRoot, substr(first.text,1,60) AS title,
        json_extract(origin.data,'$.title') AS work,
        json_extract(origin.data,'$.outputs[0].path') AS firstOutput,
        max(recent.updatedAt,coalesce(json_extract(r.data,'$.updatedAt'),0)) AS updatedAt,
        json_extract(r.data,'$.action') AS action, substr(json_extract(r.data,'$.answer'),1,80) AS answer,
        substr(last.text,1,100) AS preview, json_extract(r.data,'$.stage') AS activity, json_extract(r.data,'$.status') AS status
      FROM (SELECT min(seq) AS start, max(seq) AS end, max(at) AS updatedAt
            FROM conversation_messages WHERE tenant=? GROUP BY thread) AS recent
      JOIN conversation_messages AS first ON first.seq=recent.start
      JOIN conversation_messages AS last ON last.seq=recent.end
      LEFT JOIN entries AS folder ON folder.tenant=first.tenant AND folder.id=first.project
      LEFT JOIN creative_runs AS origin ON origin.seq=recent.start AND origin.tenant=first.tenant
      LEFT JOIN creative_runs AS r ON r.seq=recent.end AND r.tenant=last.tenant
      ORDER BY updatedAt DESC, recent.end DESC
    `
      )
      .all(this.tenant)
      .map((row) => ({
        id: String(row.id),
        projectRoot: typeof row.projectRoot === 'string' && row.projectRoot.startsWith(CLOUD_ROOT + '/') ? row.projectRoot : CLOUD_ROOT,
        title: String(
          row.work ||
            (row.firstOutput && posix.basename(String(row.firstOutput)).split(' · ')[0]) ||
            row.title
        ).split('\n')[0],
        updatedAt: Number(row.updatedAt),
        preview: String(row.preview),
        action: row.action as CreativeRun['action'],
        answer: row.answer ? String(row.answer) : undefined,
        activity: row.activity ? String(row.activity) : undefined,
        status: row.status as CreativeRun['status'] | undefined,
      }))
  }
  messages(id: string) {
    return this.db
      .prepare(
        'SELECT m.seq,m.text,m.at,r.data FROM conversation_messages m LEFT JOIN creative_runs r ON m.seq=r.seq AND m.tenant=r.tenant WHERE m.tenant=? AND m.thread=? ORDER BY m.seq DESC LIMIT 200'
      )
      .all(this.tenant, id)
      .reverse()
      .map((row) => ({
        ...(row.data ? { run: JSON.parse(String(row.data)) as CreativeRun } : {}),
        id: Number(row.seq),
        text: String(row.text),
        at: Number(row.at),
      }))
  }
  startRun(id: string | null, text: string, requestId: string, run: CreativeRun, projectRoot?: string) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const prior = this.db
        .prepare('SELECT thread FROM creative_runs WHERE tenant=? AND request=?')
        .get(this.tenant, requestId)
      if (prior) {
        this.db.exec('COMMIT')
        return { duplicate: true, thread: String(prior.thread) }
      }
      if (
        id &&
        this.db
          .prepare(
            "SELECT 1 FROM creative_runs WHERE tenant=? AND thread=? AND json_extract(data,'$.status')='running'"
          )
          .get(this.tenant, id)
      )
        throw Error('当前会话有未完成的任务')
      const summary = this.saveMessage(id, text, projectRoot)
      this.db
        .prepare(
          'INSERT INTO creative_runs(tenant,thread,request,seq,data) VALUES(?,?,?,last_insert_rowid(),?)'
        )
        .run(this.tenant, summary.id, requestId, JSON.stringify(run))
      this.db.exec('COMMIT')
      return { duplicate: false, thread: summary.id }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  syncRun(request: string, run: CreativeRun) {
    this.db
      .prepare('UPDATE creative_runs SET data=? WHERE tenant=? AND request=?')
      .run(JSON.stringify(run), this.tenant, request)
  }
  projectJobs(root: string) {
    this.get(root, 'dir')
    return this.generations.list(root)
  }
  locate(id: string) {
    const row = this.db.prepare(byId).get(this.tenant, id)
    if (row && String(row.path).startsWith(CLOUD_ROOT + '/')) return entry(row)
    return null
  }
  generatedFile(id: string) {
    const row = this.db
      .prepare('SELECT outputEntry FROM seed_records WHERE tenant=? AND id=?')
      .get(this.tenant, id)
    return row && this.locate(String(row.outputEntry))
  }
  saveMessage(id: string | null, text: string, projectRoot?: string) {
    if (typeof text !== 'string' || !text.trim() || text.length > 10000) throw Error('会话内容无效')
    const thread = id === null ? randomUUID() : id
    const first = id === null ? null : this.db
      .prepare('SELECT text,project FROM conversation_messages WHERE tenant=? AND thread=? ORDER BY seq LIMIT 1')
      .get(this.tenant, thread)
    if (id !== null && !first) throw Error('未找到会话')
    const owner = first?.project ? this.db.prepare(byId)
      .get(this.tenant, first.project)?.path : CLOUD_ROOT
    if (typeof owner !== 'string' || (owner !== CLOUD_ROOT && !owner.startsWith(CLOUD_ROOT + '/')))
      throw Error('原项目目录已移除，请先恢复目录')
    const folder = this.get(projectRoot ?? owner, 'dir')
    if (first && owner !== folder.path) throw Error('会话不属于当前项目')
    const title = String(first?.text ?? text.trim()).split('\n')[0]
    const updatedAt = Date.now()
    // No filesystem version bump or agent dispatch when saving a user message.
    this.db
      .prepare('INSERT INTO conversation_messages(tenant,thread,at,text,project) VALUES(?,?,?,?,?)')
      .run(this.tenant, thread, updatedAt, text.trim(), folder.id)
    return { id: thread, projectRoot: folder.path, title: Array.from(title).slice(0, 60).join(''), updatedAt }
  }
  notes(path: string) {
    return this.db
      .prepare('SELECT time,text FROM notes WHERE tenant=? AND entry=? ORDER BY time DESC LIMIT 200')
      .all(this.tenant, this.get(path).id)
      .map((row) => ({ time: Number(row.time), text: String(row.text) }))
      .reverse()
  }
  addNote(path: string, text: string) {
    if (typeof text !== 'string' || !text.trim() || text.length > 10000) throw Error('笔记内容无效')
    const id = this.get(path).id
    this.db.prepare('INSERT INTO notes VALUES(?,?,?,?)').run(this.tenant, id, Date.now(), text)
  }
  version() {
    return Number(this.query('SELECT n FROM versions WHERE tenant=?').get(this.tenant)?.n ?? 0)
  }
  changesSince(since: number) {
    const version = this.version()
    if (!Number.isSafeInteger(since) || since < 0 || since > version || version - since > 128)
      return { version, paths: null }
    const rows = this.db.prepare('SELECT changes FROM directory_changes WHERE tenant=? AND version>?')
      .all(this.tenant, since)
    if (rows.length !== version - since) return { version, paths: null }
    const paths = new Set<string>()
    for (const row of rows) {
      const changed: string[] | null = JSON.parse(String(row.changes))
      if (!changed) return { version, paths: null }
      for (const path of changed) paths.add(path)
      if (paths.size > 256) return { version, paths: null }
    }
    return { version, paths: [...paths] }
  }
  private lookup(path: string) {
    const parts = validPath(path).slice(1).split('/')
    const find = this.query('SELECT id FROM entries WHERE tenant=? AND parentId=? AND name=?')
    let parent = ''
    for (const part of parts.slice(0, -1)) {
      const row = find.get(this.tenant, parent, part)
      if (!row) return
      parent = String(row.id)
    }
    const row = this.query(columns + ' FROM entries WHERE tenant=? AND parentId=? AND name=?')
      .get(this.tenant, parent, parts.at(-1)!)
    return row && entry({ ...row, path })
  }
  private get(path: string, kind?: Entry['kind']) {
    const item = this.lookup(path)
    if (!item || (kind && kind !== item.kind)) throw Error('文件或文件夹不存在')
    return item
  }
  root() {
    return this.get(CLOUD_ROOT)
  }
  private seed(path: string) {
    return this.seedOf(this.get(path, 'file'))
  }
  private seedOf(item: Entry) {
    if (!isSeed(item) || item.size > seedLimit) throw Error('请选择有效的节点')
    const row = this.query('SELECT content FROM entries WHERE tenant=? AND id=?').get(this.tenant, item.id)
    if (!row?.content) throw Error('节点不存在')
    return parseSeed(Buffer.from(row.content as Uint8Array).toString('utf8'))
  }
  saveSeed(dir: string, raw: Seed) {
    const seed = seedSchema.parse(raw)
    const path = this.free(dir, seedName(seed), true)
    const result = this.upload(dir, posix.basename(path), Buffer.from(encodeSeed(seed)))
    if (!result.ok) throw Error(result.error)
    return result.path
  }
  private hash(bytes: Uint8Array) {
    return 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  }
  private priorSeed(entryId: string, seedId: string) {
    return this.query(`SELECT seedEntry,outputEntry,seedText,hash FROM seed_records
      WHERE tenant=? AND (seedEntry=? OR json_extract(seedText,'$.seedId') COLLATE NOCASE=?)
      ORDER BY rowid DESC LIMIT 1`).get(this.tenant, entryId, seedId)
  }
  private externalHash(id: string) {
    return this.query('SELECT objectHash FROM entries WHERE tenant=? AND id=?')
      .get(this.tenant, id)?.objectHash as string | null
  }
  private objectBackend() {
    if (!this.objects) throw Error('该媒体需要配置对象存储')
    return this.objects
  }
  async objectStream(file: Entry, start: number, end: number, signal?: AbortSignal) {
    const hash = this.externalHash(file.id)
    if (!hash) return null
    return this.objectBackend().read(objectKey(this.tenant, hash), start, end, file.size, signal)
  }
  async *inlineChunks(entry: Entry) {
    const read = this.query(`SELECT substr(content,?,?) AS data FROM entries
      WHERE tenant=? AND id=? AND mtime=? AND length(content)=?`)
    const chunk = 8 * 1024 * 1024
    for (let start = 0; start < entry.size; start += chunk) {
      const row = read.get(start + 1, chunk, this.tenant, entry.id, entry.mtime, entry.size)
      if (!row?.data) throw Error('文件已变化')
      yield row.data as Uint8Array
    }
  }
  private async stageObject(data: Uint8Array) {
    const hash = this.hash(data)
    const exists = this.query('SELECT 1 FROM entries WHERE tenant=? AND objectHash=? LIMIT 1').get(this.tenant, hash)
    if (!exists) await this.objectBackend().put(objectKey(this.tenant, hash), data)
    return hash
  }
  // Fetch external references before entering a write transaction. Re-resolve
  // the path and check its hash again in the transaction to detect replacements.
  private async checkedBytes(source: Entry, hash: string) {
    const stream = await this.objectStream(source, 0, source.size - 1)
    if (!stream) throw Error('参考文件已变化')
    const bytes = await buffer(stream)
    if (bytes.length !== source.size || this.hash(bytes) !== hash) throw Error('参考文件校验失败')
    return bytes
  }
  async prepareReferences(path: string, seed: Seed) {
    const ready = new Map<string, Uint8Array>()
    if (!seed.references.length || !this.objects) return ready
    const item = this.get(path, 'file')
    if (encodeSeed(this.seedOf(item)) !== encodeSeed(seed)) throw Error('提示词已修改，请重新打开')
    if (this.generations.find(item.id, seed.seedId) || this.priorSeed(item.id, seed.seedId)) return ready
    let total = 0
    for (const ref of seed.references) {
      const source = this.get(CLOUD_ROOT + '/' + ref.path, 'file')
      total += source.size
      if (total > 150 * 1024 * 1024 || !source.size || source.fileType !== ref.kind)
        throw Error('请检查参考文件的格式和大小')
      const hash = this.externalHash(source.id)
      if (!hash || ready.has(hash)) continue
      ready.set(hash, await this.checkedBytes(source, hash))
    }
    return ready
  }
  private referenceBytes(source: Entry, ready: Map<string, Uint8Array>) {
    const hash = this.externalHash(source.id)
    if (!hash) return this.content(source.path)
    const data = ready.get(hash)
    if (!data) throw Error('参考素材已变化，请重新选择')
    return data
  }
  reserveGeneration(path: string, expected: Seed, ready = new Map<string, Uint8Array>()) {
    return this.transaction(() => {
      const seed = this.seed(path)
      if (encodeSeed(seed) !== encodeSeed(expected)) throw Error('提示词已修改，请重新打开')
      if (seed.kind === 'audio') throw Error('暂不支持独立音频生成')
      const entry = this.get(path, 'file')
      const prior = this.generations.find(entry.id, seed.seedId)
      if (prior?.seedEntry === entry.id && prior.seedText === encodeSeed(seed)) return null
      if (prior || this.priorSeed(entry.id, seed.seedId)) throw Error('这个节点已经生成过，请用「重新生成」')
      this.free(posix.dirname(path), seed.outputName, true)
      const id = this.generations.reserve(entry.id, seed)
      let size = 0
      const refs = seed.references.map((ref) => {
        const source = this.get(CLOUD_ROOT + '/' + ref.path, 'file')
        size += source.size
        if (
          !source.size ||
          source.fileType !== ref.kind ||
          source.size > MAX_UPLOAD ||
          size > 150 * 1024 * 1024
        )
          throw Error('请检查参考文件的格式和大小')
        const bytes = this.referenceBytes(source, ready)
        if (ref.expectedHash && this.hash(bytes) !== ref.expectedHash)
          throw Error('参考素材已变化，请重新选择')
        return { path: ref.path, bytes }
      })
      this.quota(size, 1)
      return { id, seed, refs }
    })
  }
  generationState(...args: Parameters<Generations['set']>) {
    this.transaction(() => {
      this.generations.set(...args)
      const seed = this.locate(this.generations.get(args[0]).seedEntry)
      if (seed) this.changed.add(posix.dirname(seed.path))
    })
  }
  releaseDraft(id: string) {
    this.transaction(() => this.generations.unlockDraft(id))
  }
  resumeGeneration(id: string) {
    this.transaction(() => {
      const job = this.generations.get(id)
      if (!job.resume) throw Error('该任务无法恢复')
      this.generations.capacity()
      this.generations.set(id, 'submitted', '正在恢复原任务')
    })
  }
  async publishMedia(id: string, name: string, bytes: Uint8Array, archived: Seed, refs: Uint8Array[]) {
    const hash = this.objects ? await this.stageObject(bytes) : undefined
    this.publishGeneration(id, name, bytes, archived, refs, hash)
  }
  publishGeneration(id: string, name: string, bytes: Uint8Array, archived: Seed, refs: Uint8Array[], objectHash?: string) {
    this.transaction(() => {
      const job = this.generations.get(id)
      if (job.state === 'succeeded') return
      const row = this.db.prepare(byId).get(this.tenant, job.seedEntry)
      if (!row?.path) throw Error('找不到原节点')
      const source = entry(row)
      const dir = posix.dirname(source.path)
      const path = this.free(dir, name)
      if (
        !bytes.length ||
        archived.kind !== fileTypeOf(path) ||
        archived.seedId !== JSON.parse(job.seedText).seedId
      )
        throw Error('成品与节点不匹配')
      for (const [i, ref] of archived.references.entries()) {
        const data = refs[i]
        if (!data || this.hash(data) !== ref.expectedHash) throw Error('参考快照校验失败')
        this.db
          .prepare('INSERT OR IGNORE INTO seed_refs VALUES(?,?,?)')
          .run(this.tenant, ref.expectedHash, data)
      }
      this.quota(bytes.length, 1)
      const outputId = randomUUID(),
        hash = objectHash ?? this.hash(bytes)
      const record: Provenance = {
        id,
        seed: archived,
        manual: false,
        outputName: posix.basename(path),
        at: Date.now(),
      }
      this.insert(path, outputId, record.at, bytes, objectHash)
      this.db
        .prepare('INSERT INTO seed_records VALUES(?,?,?,?,?,?,?)')
        .run(this.tenant, id, source.id, job.seedText, outputId, hash, JSON.stringify(record))
      this.generations.set(id, 'succeeded', '成品已保存到工作区')
    })
  }
  updateSeed(path: string, expected: Seed, next: Seed) {
    return this.transaction(() => {
      const entry = this.get(path, 'file')
      if (this.generations.find(entry.id, expected.seedId) || this.priorSeed(entry.id, expected.seedId))
        throw Error('这个节点已经生成过，请用「重新生成」')
      const content = Buffer.from(draftContent(this.seed(path), expected, next, posix.basename(path)))
      this.db
        .prepare('UPDATE entries SET content=?,mtime=? WHERE tenant=? AND id=?')
        .run(content, Math.max(Date.now(), entry.mtime + 1), this.tenant, entry.id)
      this.changed.add(posix.dirname(path))
      this.quota(0, 0)
      return path
    })
  }
  attachSeed(path: string, expected: Seed, ready = new Map<string, Uint8Array>()) {
    this.transaction(() => {
      const seed = this.seed(path),
        seedText = encodeSeed(seed)
      if (seedText !== encodeSeed(expected)) throw Error('提示词已修改，请重新打开')
      const output = this.get(posix.join(posix.dirname(path), seed.outputName), 'file')
      if (!output.size || output.fileType !== seed.kind) throw Error('成品类型或大小无效')
      const hash = this.externalHash(output.id) ?? this.hash(this.content(output.path)),
        seedEntry = this.get(path).id
      if (this.generations.find(seedEntry, seed.seedId)) throw Error('这个节点已经生成过，请用「重新生成」')
      const prior = this.priorSeed(seedEntry, seed.seedId)
      if (prior?.seedEntry === seedEntry && prior.hash === hash && prior.seedText === seedText) return
      if (prior) throw Error('这个节点已经生成过，请用「重新生成」')
      let total = 0
      for (const ref of seed.references) {
        const source = this.get(CLOUD_ROOT + '/' + ref.path, 'file')
        total += source.size
        if (source.fileType !== ref.kind || !source.size || total > 150 * 1024 * 1024)
          throw Error('请检查参考文件类型和大小')
        const data = this.referenceBytes(source, ready),
          key = this.hash(data)
        if (ref.expectedHash && ref.expectedHash !== key) throw Error('参考内容已变化，请重新选择')
        ref.expectedHash = key
        this.db.prepare('INSERT OR IGNORE INTO seed_refs VALUES(?,?,?)').run(this.tenant, key, data)
      }
      this.quota(0, 0)
      const record: Provenance = {
        id: randomUUID(),
        seed,
        manual: true,
        outputName: output.name,
        at: Date.now(),
      }
      this.db
        .prepare('INSERT INTO seed_records VALUES(?,?,?,?,?,?,?)')
        .run(this.tenant, record.id, seedEntry, seedText, output.id, hash, JSON.stringify(record))
    })
  }
  mediaHistory(path: string) {
    const output = this.get(path, 'file')
    if (!['image', 'audio', 'video'].includes(output.fileType ?? '')) throw Error('请选择媒体文件')
    const hash = this.externalHash(output.id) ?? this.hash(this.content(path))
    const records = this.db
      .prepare('SELECT record FROM seed_records WHERE tenant=? AND hash=? ORDER BY rowid DESC')
      .all(this.tenant, hash)
    return { hash, records: records.map((row) => JSON.parse(String(row.record)) as Provenance) }
  }
  snapshot(id: string, index: number) {
    const row = this.db
      .prepare('SELECT record FROM seed_records WHERE tenant=? AND id=?')
      .get(this.tenant, id)
    if (!row || !Number.isInteger(index)) throw Error('未找到快照')
    const ref = (JSON.parse(String(row.record)) as Provenance).seed.references[index]
    if (!ref?.expectedHash) throw Error('未找到参考文件')
    const data = this.db
      .prepare('SELECT content FROM seed_refs WHERE tenant=? AND hash=?')
      .get(this.tenant, ref.expectedHash)
    if (!data) throw Error('快照不存在')
    return { name: ref.path, bytes: data.content as Uint8Array }
  }
  private listRows(parent: string, limit?: number, cursor?: DirectoryCursor | null) {
    const seek = cursor ? ' AND (kind,sortName,name)>(?,lower(?),?)' : ''
    const query = this.query(listing + seek + order + (limit ? ' LIMIT ?' : ''))
    query.setReturnArrays(true)
    return query.all(this.tenant, parent, ...(cursor ? [cursor.kind, cursor.name, cursor.name] : []),
      ...(limit ? [limit] : [])) as unknown as ListingRow[]
  }
  canvasOverview(path: string, timeZone: string) {
    const dir = this.get(path, 'dir')
    if ((dir.childCount ?? 0) < overviewThreshold) return null
    const snapshot = this.layoutFor(dir.id)
    if (snapshot.document && !snapshot.document.grouping) return null
    // A seed and its output can be in different months. Keep projection atomic.
    if (this.db.prepare(`SELECT 1 FROM entries INDEXED BY canvas_seeds WHERE tenant=? AND parentId=? AND kind='file'
      AND substr(sortName,-10)='.seed.json' LIMIT 1`).get(this.tenant, dir.id)) return null
    const dirs = this.db.prepare(columns + ` FROM entries WHERE tenant=? AND parentId=? AND kind='dir'
      ORDER BY sortName,name LIMIT ?`).all(this.tenant, dir.id, keepDirsMax + 1)
    if (dirs.length > keepDirsMax) return null
    const buckets = canvasBuckets(this.db, this.tenant, dir.id, timeZone, dir.childCount! - dirs.length)
    if (!buckets || buckets.reduce((n,b) => n + b.count, dirs.length) !== dir.childCount) return null
    const entries = dirs.map(row => entry({ ...row, path: path + '/' + row.name }))
    return { entries, snapshot, index: { directory: dir.id, version: this.version(), buckets } }
  }
  private currentDirectory(path: string, id: string, version: number) {
    const dir = this.get(path, 'dir')
    if (dir.id !== id) return null
    if (version !== this.version()) {
      const changed = this.changesSince(version).paths
      if (!changed || changed.includes(path)) return null
    }
    return dir
  }
  canvasFiles(path: string, directory: string, version: number, range: { offset: number; count: number }) {
    const dir = this.currentDirectory(path, directory, version)
    if (!dir) return null
    const { offset, count } = range
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 1 || count > bucketSize)
      throw Error('画布范围无效')
    // Seek from the nearer end of the time index. The client never supplies
    // the total, since it may have changed since a previous viewport.
    let skip = offset
    const reverse = offset > (dir.childCount ?? 0) / 2
    if (reverse) {
      const folders = this.query("SELECT count(*) AS n FROM entries WHERE tenant=? AND parentId=? AND kind='dir'")
        .get(this.tenant, directory)!
      skip = (dir.childCount ?? 0) - Number(folders.n) - offset - count
      if (skip < 0) return null
    }
    const sort = reverse ? 'mtime ASC,sortName DESC,name DESC' : 'mtime DESC,sortName,name'
    const query = this.query(listing + " AND kind='file' ORDER BY " + sort + " LIMIT ? OFFSET ?")
    query.setReturnArrays(true)
    const rows = query.all(this.tenant, directory, count, skip) as unknown as ListingRow[]
    return rows.length === count ? this.hydrate(dir, reverse ? rows.reverse() : rows) : null
  }
  canvasPosition(path: string, directory: string, version: number) {
    const parent = posix.dirname(validPath(path))
    if (!this.currentDirectory(parent, directory, version)) return null
    const file = this.lookup(path)
    if (file?.kind !== 'file') return null
    const ahead = this.db.prepare(`SELECT count(*) AS n FROM entries WHERE tenant=? AND parentId=?
      AND kind='file' AND mtime>?`).get(this.tenant, directory, file.mtime)!
    const ties = this.db.prepare(`SELECT count(*) AS n FROM entries WHERE tenant=? AND parentId=?
      AND kind='file' AND mtime=? AND (sortName,name)<(lower(?),?)`)
      .get(this.tenant, directory, file.mtime, file.name, file.name)!
    return Number(ahead.n) + Number(ties.n)
  }
  list(path: string) {
    const dir = this.get(path, 'dir')
    return this.hydrate(dir, this.listRows(dir.id))
  }
  listPage(path: string, cursor?: DirectoryCursor | null): DirectoryPage {
    const dir = this.get(path, 'dir')
    const version = this.version()
    const total = dir.childCount ?? 0
    if (cursor != null) {
      if (cursor.kind !== 'dir' && cursor.kind !== 'file') throw Error('分页参数无效')
      validName(cursor.name)
      const changed = cursor.version === version ? [] : this.changesSince(cursor.version).paths
      if (cursor.directory !== dir.id || !changed || changed.includes(path))
        return { items: [], total, next: null, stale: true }
    }
    // Keyset pagination with a binary tie-breaker for names differing by case.
    const limit = 512
    const rows = this.listRows(dir.id, limit + 1, cursor)
    const more = rows.length > limit
    if (more) rows.pop()
    const items = this.hydrate(dir, rows)
    const last = items.at(-1)
    const next = more && last ? { directory: dir.id, version, kind: last.kind, name: last.name } : null
    return { items, next, total }
  }
  readBranch(from: string, target: string) {
    validPath(from)
    validPath(target)
    if (!target.startsWith(from + '/')) throw Error('目标不在当前目录内')
    const result: DirectorySnapshot[] = []
    let dir = this.get(from, 'dir')
    let remaining = 512, bytes = 0
    // Never truncate a directory: layout/grouping requires a complete snapshot.
    for (const part of target.slice(from.length + 1).split('/')) {
      if ((dir.childCount ?? 0) > remaining) break
      const entries = this.hydrate(dir, this.listRows(dir.id))
      const value = { path: dir.path, entries, snapshot: this.layoutFor(dir.id) }
      bytes += Buffer.byteLength(JSON.stringify(value))
      if (bytes > 192 * 1024) break
      result.push(value)
      remaining -= entries.length
      const child = entries.find(e => e.name === part)
      if (child?.kind !== 'dir') break
      dir = child
    }
    return result
  }
  // Read only tenant-local rows. The search route never fetches a remote media object.
  private *searchBatches(path:string) {
    const dir = this.get(path,'dir')
    // Keep seed pairs on one page; use the directory's keyset index otherwise.
    const pairs = this.query(`SELECT 1 FROM entries INDEXED BY canvas_seeds WHERE tenant=? AND parentId=?
      AND kind='file' AND substr(sortName,-10)='.seed.json' LIMIT 1`).get(this.tenant,dir.id)
    const limit=pairs?undefined:512
    let cursor: DirectoryCursor | null=null
    do {
      const recipes=new Map<string,Recipe[]>()
      const entries=this.hydrate(dir,this.listRows(dir.id,limit,cursor),recipes)
      const media = new Map(entries.filter(e=>['image','video','audio'].includes(e.fileType??'')).map(e=>[e.id,e.path]))
      if (media.size) {
        const ids=JSON.stringify([...media.keys()])
        const records=this.query(`SELECT outputEntry,record FROM seed_records
          WHERE tenant=? AND outputEntry IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC`)
        for(const row of records.iterate(this.tenant,ids)){
          const output=media.get(String(row.outputEntry))!
          const history=recipes.get(output)??[]
          history.push((JSON.parse(String(row.record)) as Provenance).seed)
          recipes.set(output,history)
        }
      }
      yield searchDocuments(entries,recipes)
      const last=entries.at(-1)
      if(!limit||entries.length<limit||!last)break
      cursor={directory:dir.id,version:this.version(),kind:last.kind,name:last.name}
    }while(cursor)
  }
  searchSource(): SearchSource {
    return {
      batches: path => this.searchBatches(path),
      read: (file,bytes) => {
        const row = this.query('SELECT substr(content,1,?) AS data FROM entries WHERE tenant=? AND id=? AND mtime=?')
          .get(bytes,this.tenant,file.id,file.mtime)
        if (!row?.data) throw Error('文件已更改')
        return Buffer.from(row.data as Uint8Array).toString('utf8')
      }
    }
  }
  private hydrate(dir: Entry, rows: ListingRow[], recipes?:Map<string,Recipe[]>) {
    const items = rows.map(([id, name, kind, mtime, size, children, csvRev, refs]) => {
      const file: Entry = {
        id, name, kind, path: dir.path + '/' + name, mtime, size,
        childCount: kind === 'dir' ? children : undefined,
        fileType: kind === 'file' ? fileTypeOf(name) : undefined,
      }
      if (csvRev) file.csvRevision = csvRev
      if (refs) file.generationRefs = generationRefs(JSON.parse(refs))
      return file
    })
    for (const file of items.filter(isSeed)) {
      try {
        const seed = this.seedOf(file)
        recipes?.set(file.path,[seed])
        file.seed = seedCard(seed)
        const row = this.priorSeed(file.id, seed.seedId)
        if (row) Object.assign(file.seed, { state: 'used', phase: '已使用' })
        const result =
          row?.seedEntry === file.id && row.seedText === encodeSeed(seed) &&
          this.query('SELECT name FROM entries WHERE tenant=? AND parentId=? AND id=?')
            .get(this.tenant, dir.id, row.outputEntry)
        if (result) file.seed = { ...file.seed, phase: '已关联', state: 'linked', result: String(result.name) }
        this.generations.describe(file.id, seed, file.seed)
      } catch {
        file.seed = invalidSeed
      }
    }
    return items
  }
  resolve(path: string) {
    const item = this.lookup(path)
    return { path, exists: !!item, inRoot: true, hidden: false, entry: item }
  }
  findChild(dir: string, name: string) {
    const path = dir + '/' + name
    try {
      validName(name)
      validPath(path)
    } catch {
      return undefined
    }
    return this.lookup(path)
  }
  complete(path: string) {
    if (typeof path !== 'string' || path.length > 4096 || !path.startsWith('/')) throw Error('路径超出工作区')
    const base = path.slice(0, path.lastIndexOf('/') + 1)
    if (base === '/') return { base, items: CLOUD_ROOT.startsWith(path) ? [{ name: CLOUD_ROOT.slice(1), dir: true }] : [] }
    const dir = this.get(base.slice(0, -1), 'dir')
    const prefix = path.slice(base.length)
    // SQLite lower() folds ASCII just like the previous NOCASE order. Keep
    // the final prefix comparison literal and case-sensitive (including %/_).
    const items: { name: string; dir: boolean }[] = []
    const find = this.db.prepare(`SELECT name FROM entries WHERE tenant=? AND parentId=? AND kind=?
      AND sortName>=lower(?) AND sortName<lower(?) || x'ff' AND instr(name,?)=1
      ORDER BY sortName,name LIMIT ?`)
    for (const kind of ['dir', 'file']) {
      for (const row of find.all(this.tenant, dir.id, kind, prefix, prefix, prefix, 50 - items.length))
        items.push({ name: String(row.name), dir: kind === 'dir' })
      if (items.length === 50) break
    }
    return { base, items }
  }
  // Only candidate names are needed to allocate Agent outputs. SQLite folds
  // ASCII case only, so stop narrowing before the first non-ASCII cased letter.
  outputCandidates(dir: string, stem: string) {
    const parent = this.get(dir, 'dir')
    let prefix = ''
    for (const ch of stem.replace(/-v\d{1,8}$/i, '')) {
      if (ch.charCodeAt(0) > 127 && ch.toLowerCase() !== ch.toUpperCase()) break
      prefix += ch
    }
    const find = this.db.prepare(`SELECT name FROM entries WHERE tenant=? AND parentId=? AND kind=?
      AND sortName>=lower(?) AND sortName<lower(?) || x'ff'`)
    return ['dir','file'].flatMap(kind => find.all(this.tenant, parent.id, kind, prefix, prefix))
      .map(row => ({ name: String(row.name) }))
  }
  private free(dir: string, name: string, exact = false) {
    const parent = this.get(dir, 'dir')
    let path = validPath(dir + '/' + validName(name))
    const ext = posix.extname(name),
      stem = posix.basename(name, ext)
    const exists = this.db.prepare('SELECT 1 FROM entries WHERE tenant=? AND parentId=? AND name=?')
    for (let i = 2; exists.get(this.tenant, parent.id, posix.basename(path)); i++) {
      if (exact) throw Error('已有同名文件')
      path = validPath(dir + '/' + stem + ' ' + i + ext)
    }
    return path
  }
  private quota(extra: number, count: number) {
    const row = this.db.prepare('SELECT items AS n,bytes FROM usage WHERE tenant=?').get(this.tenant)!
    if (Number(row.n) + count > 50000 || Number(row.bytes) + extra > 2 * 1024 ** 3)
      throw Error('已达空间限额（2 GB 或 5 万项）')
  }
  private insert(path: string, id: string, time: number, data: Uint8Array | null, objectHash?: string) {
    const parent = this.get(posix.dirname(path), 'dir')
    const name = posix.basename(path)
    this.db.prepare(`INSERT INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime,content,objectHash,objectSize)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(this.tenant, id, parent.id, name, name.length, data ? 'file' : 'dir',
        time, objectHash ? null : data, objectHash ?? null, objectHash && data ? data.length : null)
    this.changedEntry(path)
  }
  private create(dir: string, name: string, data: Uint8Array | null, objectHash?: string): MoveResult {
    return this.transaction(() => {
      const path = this.free(dir, name)
      this.quota(data?.length ?? 0, 1)
      this.insert(path, randomUUID(), Date.now(), data, objectHash)
      return { ok: true, path }
    })
  }
  async ingest(dir: string, name: string, data: Uint8Array) {
    if (!this.objects || !data.length || !['image','video','audio'].includes(fileTypeOf(name)))
      return this.upload(dir, name, data)
    if (data.length > MAX_UPLOAD) throw Error('文件超过 64 MB')
    const parent = this.get(dir, 'dir')
    this.free(dir, name)
    this.quota(data.length, 1)
    const hash = await this.stageObject(data)
    if (this.get(dir, 'dir').id !== parent.id) throw Error('上传目录已变化')
    return this.create(dir, name, data, hash)
  }
  upload(dir: string, name: string, data: Uint8Array) {
    if (data.length > MAX_UPLOAD) throw Error('文件超过 64 MB')
    return this.create(dir, name, data)
  }
  mkdir(dir: string, name = '新建文件夹') {
    return this.create(dir, name, null)
  }
  createFile(dir: string, kind: NewFileKind) {
    const template = FILE_TEMPLATES.find((t) => t.id === kind)
    if (!template) throw Error('未知模板')
    return this.create(dir, template.name, Buffer.from(template.content))
  }
  content(path: string, start = 0, length = 300 * 1024 * 1024) {
    const file = this.get(path, 'file')
    if (this.externalHash(file.id)) throw Error('请通过对象存储读取媒体')
    return this.db
      .prepare('SELECT substr(content,?,?) AS value FROM entries WHERE tenant=? AND id=?')
      .get(start + 1, length, this.tenant, file.id)!.value as Uint8Array
  }
  private editable(path: string) {
    const e = this.get(path)
    if (path === CLOUD_ROOT) throw Error('不能修改根目录')
    return e
  }
  private transfer(from: string, to: string, copy = false, trashed = false, restoreId?: string): MoveResult {
    if (to === from || to.startsWith(from + '/')) throw Error('不能移入自身或子目录')
    if (trashed) this.generations.assertRemovable(from)
    const id = restoreId ?? this.editable(from).id
    const parent = trashed ? removedParent : this.get(posix.dirname(to), 'dir').id
    const name = posix.basename(to)
    if (!trashed) checkSubtree(this.db, this.tenant, id, to)
    if (copy) {
      const rows = this.db.prepare(`WITH RECURSIVE tree(id,parentId,name,bytes) AS (
        SELECT id,parentId,name,coalesce(objectSize,length(content)) FROM entries WHERE tenant=? AND id=?
        UNION ALL SELECT e.id,e.parentId,e.name,coalesce(e.objectSize,length(e.content)) FROM tree t
          CROSS JOIN entries e ON e.tenant=? AND e.parentId=t.id
      ) SELECT * FROM tree`).all(this.tenant, id, this.tenant)
      this.quota(rows.reduce((n, row) => n + Number(row.bytes), 0), rows.length)
      const ids = new Map(rows.map(row => [row.id, randomUUID()]))
      const clone = this.db.prepare(`INSERT INTO entries(tenant,id,parentId,name,nameUnits,kind,mtime,content,layout,rev,csv,csvRev,objectHash,objectSize)
        SELECT tenant,?,?,?,?,kind,mtime,content,layout,rev,csv,csvRev,objectHash,objectSize FROM entries WHERE tenant=? AND id=?`)
      for (const row of rows) {
        const label = row.id === id ? name : String(row.name)
        clone.run(ids.get(row.id)!, row.id === id ? parent : ids.get(row.parentId)!, label, label.length, this.tenant, row.id)
      }
    } else {
      this.db.prepare('UPDATE entries SET name=?,nameUnits=?,parentId=?,original=? WHERE tenant=? AND id=?')
        .run(name, name.length, parent, trashed ? from : null, this.tenant, id)
      if (!restoreId) this.changedEntry(from)
    }
    if (!trashed) this.changedEntry(to)
    return { ok: true, path: to }
  }
  // A corrected extension can turn an uploaded object into an editable CSV
  // or seed. Only materialize within the normal editing limits.
  async moveForApi(path: string, dir: string | undefined, name?: string) {
    const destination = dir ?? posix.dirname(validPath(path))
    if (!name || (!isCsv(name) && !name.toLowerCase().endsWith(seedSuffix)))
      return this.move(path, destination, name)
    const source = this.editable(path)
    const hash = this.externalHash(source.id)
    if (!hash || source.size > (isCsv(name) ? 8 * 1024 * 1024 : seedLimit))
      return this.move(path, destination, name)
    const bytes = await this.checkedBytes(source, hash)
    return this.transaction(() => {
      if (this.editable(path).id !== source.id || this.externalHash(source.id) !== hash)
        throw Error('原文件已变化')
      const to = this.free(destination, name, true)
      this.db.prepare('UPDATE entries SET content=?,objectHash=NULL,objectSize=NULL WHERE tenant=? AND id=?')
        .run(bytes, this.tenant, source.id)
      return this.transfer(path, to)
    })
  }
  move(path: string, dir: string, name?: string) {
    return this.transaction(() => {
      const source = this.editable(path)
      return this.transfer(
        path,
        this.free(dir, name === undefined ? source.name : validName(name), name !== undefined)
      )
    })
  }
  rename(path: string, name: string) {
    return this.move(path, posix.dirname(validPath(path)), validName(name))
  }
  paste(path: string, dir: string, mode: 'copy' | 'cut') {
    if (mode !== 'cut' && mode !== 'copy') throw Error('无效粘贴方式')
    const dest = this.transaction(() => {
      const to = this.free(dir, this.editable(path).name)
      this.transfer(path, to, mode === 'copy')
      return to
    })
    return { mode, completed: [{ from: path, path: dest }], failed: [] }
  }
  trash(path: string, revision?: string): MoveResult {
    return this.transaction(() => {
      const e = this.editable(path)
      if (revision !== undefined && entryRevision(e) !== revision) throw Error('文件已变化')
      this.transfer(path, '/.removed/' + e.id, false, true)
      return { ok: true, path }
    })
  }
  removed() {
    return this.db
      .prepare(
        'SELECT id,original AS path,kind,mtime,coalesce(objectSize,length(content)) AS size FROM entries WHERE tenant=? AND original IS NOT NULL'
      )
      .all(this.tenant)
      .map(entry)
  }
  restore(id: string) {
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT original FROM entries WHERE tenant=? AND id=? AND original IS NOT NULL')
        .get(this.tenant, id)
      if (!row) throw Error('没有找到此项目')
      const old = String(row.original)
      const dir = this.resolve(posix.dirname(old)).entry?.kind === 'dir' ? posix.dirname(old) : CLOUD_ROOT
      return this.transfer(removedParent + '/' + id, this.free(dir, posix.basename(old)), false, false, id)
    })
  }
  rmdirEmpty(path: string): MoveResult {
    return this.transaction(() => {
      const e = this.editable(path)
      if (e.kind !== 'dir' || e.childCount) throw Error('只能撤销空目录')
      if (this.notes(path).length) throw Error('目录已有笔记，不能撤销新建')
      this.db.prepare('DELETE FROM entries WHERE tenant=? AND id=?').run(this.tenant, e.id)
      this.changedEntry(path)
      return { ok: true, path }
    })
  }
  readLayout(path: string) {
    return this.layoutFor(this.get(path, 'dir').id)
  }
  private layoutFor(id: string) {
    const row = this.query('SELECT layout,rev FROM entries WHERE tenant=? AND id=?')
      .get(this.tenant, id)!
    return {
      document: row.layout ? parseDirectoryLayout(JSON.parse(String(row.layout))) : null,
      revision: row.rev as string | null,
    }
  }
  saveLayouts(writes: LayoutWrite[]): LayoutSaveResult {
    if (!Array.isArray(writes) || writes.length > 128) throw Error('保存请求无效')
    return this.transaction(() => {
      const snapshots = writes.map((w) => {
        const dir = this.get(w.path, 'dir')
        const last = this.layoutFor(dir.id)
        let { document } = w
        if (last.revision !== w.expectedRevision) {
          if (!last.document || !w.document || !isPatch(w.patch)) throw Error('布局已变化，请刷新重试')
          document = applyPatch(last.document, w.patch).document
        }
        if (w.document === null && !last.revision) throw Error('没有可还原的布局')
        const snapshot =
          document === null
            ? { document: null, revision: null }
            : { document: parseDirectoryLayout(document), revision: randomUUID() }
        this.db
          .prepare('UPDATE entries SET layout=?,rev=? WHERE tenant=? AND id=?')
          .run(
            snapshot.document ? JSON.stringify(snapshot.document) : null,
            snapshot.revision,
            this.tenant,
            dir.id
          )
        this.changed.add(w.path)
        return { path: w.path, snapshot }
      })
      return { ok: true, snapshots }
    })
  }
  readCsv(path: string) {
    if (!isCsv(path) || this.get(path, 'file').size > 8 * 1024 * 1024) throw Error('仅支持 8 MB 以内的表格')
    const bytes = Buffer.from(this.content(path))
    const contentRevision = bytes.equals(Buffer.from(bytes.toString('utf8'))) ? this.hash(bytes) : undefined
    const text = decodeText(bytes)
    if (text === null) throw Error('无法解码文本')
    const row = this.db
      .prepare('SELECT csv,csvRev FROM entries WHERE tenant=? AND id=?')
      .get(this.tenant, this.get(path).id)!
    const schema = parseCsvSchema(row.csv ? JSON.parse(String(row.csv)) : { version: 1, columns: [] })
    return {
      contentRevision,
      text,
      data: parseCsv(text, csvDelimiter(path)),
      schema,
      revision: row.csvRev as string | null,
    }
  }
  editCsv(path: string, edit: CsvEdit, expected: string) {
    return this.transaction(() => {
      const entry = this.get(path, 'file')
      if (!isCsv(path) || entry.size > 8 * 1024 * 1024) throw Error('仅支持 8 MB 以内的表格')
      const bytes = Buffer.from(this.content(path))
      if (this.hash(bytes) !== expected) throw Error('表格已被其他窗口或 Agent 修改，请刷新后重试')
      const raw = bytes.toString('utf8')
      if (!bytes.equals(Buffer.from(raw))) throw Error('请先将表格转为 UTF-8 编码')
      const next = Buffer.from(patchCsv(path, raw, edit))
      this.db
        .prepare('UPDATE entries SET content=?,mtime=? WHERE tenant=? AND id=?')
        .run(next, Math.max(Date.now(), entry.mtime + 1), this.tenant, entry.id)
      this.changed.add(posix.dirname(path))
      this.quota(0, 0)
      return this.hash(next)
    })
  }
  saveSchema(path: string, schema: CsvSchema, expected: string | null): CsvSchemaResult {
    return this.transaction(() => {
      if (this.readCsv(path).revision !== expected) throw Error('表格配置已变化')
      const revision = randomUUID()
      this.db
        .prepare('UPDATE entries SET csv=?,csvRev=? WHERE tenant=? AND id=?')
        .run(JSON.stringify(parseCsvSchema(schema)), revision, this.tenant, this.get(path).id)
      this.changed.add(posix.dirname(path))
      return { ok: true, revision }
    })
  }
  attachments(path: string, refs: string[]) {
    this.get(path, 'file')
    if (!Array.isArray(refs) || refs.length > 500) throw Error('附件请求无效')
    return refs.map((reference) => {
      try {
        if (typeof reference !== 'string' || !isImageReference(reference) || /^[\\/]/.test(reference))
          throw Error()
        const f = this.get(posix.resolve(posix.dirname(path), reference), 'file')
        return { reference, path: f.path, url: cloudUrl(f.path) + '&v=' + f.id }
      } catch {
        return { reference, error: '未找到图片' }
      }
    })
  }
}
