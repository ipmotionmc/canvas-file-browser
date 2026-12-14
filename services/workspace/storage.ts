import type { CreativeRun } from '@core/creative'
import { Generations, initGenerations } from './generations'
import { DatabaseSync } from 'node:sqlite'
import {
  seedSchema,
  draftContent,
  seedCard,
  generationRefs,
  invalidSeed,
  seedName,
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
import { CLOUD_ROOT, MAX_UPLOAD, cloudUrl, type CloudApi } from '@core/cloud'
import { entryRevision, fileTypeOf, type Entry, type MoveResult } from '@core/types'
import { FILE_TEMPLATES, type NewFileKind } from '@core/fileTemplates'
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
    CREATE TABLE IF NOT EXISTS entries (
      tenant TEXT NOT NULL, path TEXT NOT NULL, id TEXT NOT NULL, parent TEXT NOT NULL,
      kind TEXT NOT NULL, mtime INTEGER NOT NULL, content BLOB, layout TEXT, rev TEXT,
      csv TEXT, csvRev TEXT, original TEXT,
      PRIMARY KEY(tenant,path), UNIQUE(tenant,id)
    );
    CREATE INDEX IF NOT EXISTS by_parent ON entries(tenant,parent);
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
const columns = `SELECT id,path,kind,mtime,coalesce(length(content),0) AS size,
  (SELECT count(*) FROM entries child WHERE child.tenant=e.tenant AND child.parent=e.path) AS childCount`
const meta = columns + ' FROM entries e WHERE tenant=? AND '
// Stable output IDs also survive moving the result away from its recipe.
const listing =
  columns +
  `,
  (SELECT json_extract(record,'$.seed.references') FROM seed_records
    WHERE tenant=e.tenant AND outputEntry=e.id ORDER BY rowid DESC LIMIT 1) AS refs
  FROM entries e WHERE tenant=? AND parent=? ORDER BY kind,path COLLATE NOCASE`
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
    private tenant: string
  ) {
    this.generations = new Generations(db, tenant)
    db.prepare('INSERT OR IGNORE INTO entries(tenant,path,id,parent,kind,mtime) VALUES(?,?,?,?,?,?)').run(
      tenant,
      CLOUD_ROOT,
      randomUUID(),
      '',
      'dir',
      Date.now()
    )
  }
  private transaction<T>(action: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      this.db
        .prepare('INSERT INTO versions VALUES(?,1) ON CONFLICT(tenant) DO UPDATE SET n=n+1')
        .run(this.tenant)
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
      SELECT first.thread AS id, folder.path AS projectRoot, substr(first.text,1,60) AS title,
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
    const row = this.db.prepare(meta + 'id=?').get(this.tenant, id)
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
    const owner = first?.project ? this.db.prepare('SELECT path FROM entries WHERE tenant=? AND id=?')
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
    return Number(this.db.prepare('SELECT n FROM versions WHERE tenant=?').get(this.tenant)?.n ?? 0)
  }
  private get(path: string, kind?: Entry['kind']) {
    const row = this.db.prepare(meta + 'path=?').get(this.tenant, validPath(path))
    if (!row || (kind && kind !== row.kind)) throw Error('文件或文件夹不存在')
    return entry(row)
  }
  root() {
    return this.get(CLOUD_ROOT)
  }
  private seed(path: string) {
    const item = this.get(path, 'file')
    if (!isSeed(item) || item.size > seedLimit) throw Error('请选择有效的种子文件')
    return parseSeed(Buffer.from(this.content(path)).toString('utf8'))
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
    return this.db
      .prepare(
        "SELECT seedEntry,outputEntry,seedText,hash FROM seed_records WHERE tenant=? AND (seedEntry=? OR json_extract(seedText,'$.seedId') COLLATE NOCASE=?) ORDER BY rowid DESC LIMIT 1"
      )
      .get(this.tenant, entryId, seedId)
  }
  reserveGeneration(path: string, expected: Seed) {
    return this.transaction(() => {
      const seed = this.seed(path)
      if (encodeSeed(seed) !== encodeSeed(expected)) throw Error('种子内容已变化，请重新打开')
      if (seed.kind === 'audio') throw Error('暂不支持独立音频生成')
      const entry = this.get(path, 'file')
      const prior = this.generations.find(entry.id, seed.seedId)
      if (prior?.seedEntry === entry.id && prior.seedText === encodeSeed(seed)) return null
      if (prior || this.priorSeed(entry.id, seed.seedId)) throw Error('该种子已使用，请新建种子')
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
        const bytes = this.content(source.path)
        if (ref.expectedHash && this.hash(bytes) !== ref.expectedHash)
          throw Error('参考素材已变化，请重新选择')
        return { path: ref.path, bytes }
      })
      this.quota(size, 1)
      return { id, seed, refs }
    })
  }
  generationState(...args: Parameters<Generations['set']>) {
    this.transaction(() => this.generations.set(...args))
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
  publishGeneration(id: string, name: string, bytes: Uint8Array, archived: Seed, refs: Uint8Array[]) {
    this.transaction(() => {
      const job = this.generations.get(id)
      if (job.state === 'succeeded') return
      const row = this.db.prepare(meta + 'id=?').get(this.tenant, job.seedEntry)
      if (!row) throw Error('找不到原种子文件')
      const source = entry(row)
      const dir = posix.dirname(source.path)
      const path = this.free(dir, name)
      if (
        !bytes.length ||
        archived.kind !== fileTypeOf(path) ||
        archived.seedId !== JSON.parse(job.seedText).seedId
      )
        throw Error('成品与种子不匹配')
      for (const [i, ref] of archived.references.entries()) {
        const data = refs[i]
        if (!data || this.hash(data) !== ref.expectedHash) throw Error('参考快照校验失败')
        this.db
          .prepare('INSERT OR IGNORE INTO seed_refs VALUES(?,?,?)')
          .run(this.tenant, ref.expectedHash, data)
      }
      this.quota(bytes.length, 1)
      const outputId = randomUUID(),
        hash = this.hash(bytes)
      const record: Provenance = {
        id,
        seed: archived,
        manual: false,
        outputName: posix.basename(path),
        at: Date.now(),
      }
      this.db
        .prepare("INSERT INTO entries(tenant,path,id,parent,kind,mtime,content) VALUES(?,?,?,?,'file',?,?)")
        .run(this.tenant, path, outputId, dir, record.at, bytes)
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
        throw Error('种子已关联成品，请另存新版本')
      const content = Buffer.from(draftContent(this.seed(path), expected, next))
      this.db
        .prepare('UPDATE entries SET content=?,mtime=? WHERE tenant=? AND path=?')
        .run(content, Math.max(Date.now(), entry.mtime + 1), this.tenant, path)
      this.quota(0, 0)
      return path
    })
  }
  attachSeed(path: string, expected: Seed) {
    this.transaction(() => {
      const seed = this.seed(path),
        seedText = encodeSeed(seed)
      if (seedText !== encodeSeed(expected)) throw Error('种子内容已变化，请重新打开')
      const output = this.get(posix.join(posix.dirname(path), seed.outputName), 'file')
      if (!output.size || output.fileType !== seed.kind) throw Error('成品类型或大小无效')
      const hash = this.hash(this.content(output.path)),
        seedEntry = this.get(path).id
      if (this.generations.find(seedEntry, seed.seedId)) throw Error('该种子已提交，请新建种子')
      const prior = this.priorSeed(seedEntry, seed.seedId)
      if (prior?.seedEntry === seedEntry && prior.hash === hash && prior.seedText === seedText) return
      if (prior) throw Error('种子已使用，请新建种子')
      let total = 0
      for (const ref of seed.references) {
        const source = this.get(CLOUD_ROOT + '/' + ref.path, 'file')
        total += source.size
        if (source.fileType !== ref.kind || !source.size || total > 150 * 1024 * 1024)
          throw Error('请检查参考文件类型和大小')
        const data = this.content(source.path),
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
    const hash = this.hash(this.content(path))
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
  list(path: string) {
    this.get(path, 'dir')
    const items = this.db
      .prepare(listing)
      .all(this.tenant, path)
      .map((row) => {
        const file = entry(row)
        if (row.refs) file.generationRefs = generationRefs(JSON.parse(String(row.refs)))
        return file
      })
    const byId = new Map(items.map((item) => [item.id, item]))
    for (const file of items.filter(isSeed)) {
      try {
        const seed = this.seed(file.path)
        file.seed = seedCard(seed)
        const row = this.priorSeed(file.id, seed.seedId)
        if (row) Object.assign(file.seed, { state: 'used', phase: '已使用' })
        const result =
          row?.seedEntry === file.id && row.seedText === encodeSeed(seed) && byId.get(String(row.outputEntry))
        if (result) file.seed = { ...file.seed, phase: '已关联', state: 'linked', result: result.name }
        this.generations.describe(file.id, seed, file.seed)
      } catch {
        file.seed = invalidSeed
      }
    }
    return items
  }
  resolve(path: string) {
    const row = this.db.prepare(meta + 'path=?').get(this.tenant, validPath(path))
    return { path, exists: !!row, inRoot: true, hidden: false, entry: row && entry(row) }
  }
  complete(path: string) {
    const base = path.slice(0, path.lastIndexOf('/') + 1)
    const items = (base === '/' ? [this.root()] : this.list(base.slice(0, -1)))
      .filter((e) => e.path.startsWith(path))
      .slice(0, 50)
      .map((e) => ({ name: e.name, dir: e.kind === 'dir' }))
    return { base, items }
  }
  private free(dir: string, name: string, exact = false) {
    this.get(dir, 'dir')
    let path = validPath(dir + '/' + validName(name))
    const ext = posix.extname(name),
      stem = posix.basename(name, ext)
    const exists = this.db.prepare('SELECT 1 FROM entries WHERE tenant=? AND path=?')
    for (let i = 2; exists.get(this.tenant, path); i++) {
      if (exact) throw Error('已有同名文件')
      path = validPath(dir + '/' + stem + ' ' + i + ext)
    }
    return path
  }
  private quota(extra: number, count: number) {
    const row = this.db
      .prepare(
        'SELECT count(*) AS n, coalesce(sum(length(content)),0) + (SELECT coalesce(sum(length(content)),0) FROM seed_refs WHERE tenant=?) AS bytes FROM entries WHERE tenant=?'
      )
      .get(this.tenant, this.tenant)!
    if (Number(row.n) + count > 50000 || Number(row.bytes) + extra > 2 * 1024 ** 3)
      throw Error('已达空间限额（2 GB 或 5 万项）')
  }
  private create(dir: string, name: string, data: Uint8Array | null): MoveResult {
    return this.transaction(() => {
      const path = this.free(dir, name)
      this.quota(data?.length ?? 0, 1)
      this.db
        .prepare('INSERT INTO entries(tenant,path,id,parent,kind,mtime,content) VALUES(?,?,?,?,?,?,?)')
        .run(this.tenant, path, randomUUID(), dir, data ? 'file' : 'dir', Date.now(), data)
      return { ok: true, path }
    })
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
    this.get(path, 'file')
    return this.db
      .prepare('SELECT substr(content,?,?) AS value FROM entries WHERE tenant=? AND path=?')
      .get(start + 1, length, this.tenant, path)!.value as Uint8Array
  }
  private editable(path: string) {
    const e = this.get(path)
    if (path === CLOUD_ROOT) throw Error('不能修改根目录')
    return e
  }
  private transfer(from: string, to: string, copy = false, trashed = false): MoveResult {
    if (to === from || to.startsWith(from + '/')) throw Error('不能移入自身或子目录')
    if (trashed) this.generations.assertRemovable(from)
    const start = from + '/'
    const rows = this.db
      .prepare(
        'SELECT path,length(content) AS bytes FROM entries WHERE tenant=? AND (path=? OR (path>=? AND path<?))'
      )
      .all(this.tenant, from, start, from + '0')
    if (copy)
      this.quota(
        rows.reduce((n, row) => n + Number(row.bytes), 0),
        rows.length
      )
    const update = this.db.prepare('UPDATE entries SET path=?,parent=?,original=? WHERE tenant=? AND path=?')
    const clone = this.db
      .prepare(`INSERT INTO entries(path,parent,id,tenant,kind,mtime,content,layout,rev,csv,csvRev)
      SELECT ?,?,?,tenant,kind,mtime,content,layout,rev,csv,csvRev FROM entries WHERE tenant=? AND path=?`)
    for (const row of rows) {
      const dest = to + String(row.path).slice(from.length)
      if (!trashed) validPath(dest)
      if (copy) clone.run(dest, posix.dirname(dest), randomUUID(), this.tenant, row.path)
      else
        update.run(
          dest,
          posix.dirname(dest),
          trashed && row.path === from ? from : null,
          this.tenant,
          row.path
        )
    }
    return { ok: true, path: to }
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
        'SELECT id,original AS path,kind,mtime,length(content) AS size FROM entries WHERE tenant=? AND original IS NOT NULL'
      )
      .all(this.tenant)
      .map(entry)
  }
  restore(id: string) {
    return this.transaction(() => {
      const row = this.db
        .prepare('SELECT path,original FROM entries WHERE tenant=? AND id=? AND original IS NOT NULL')
        .get(this.tenant, id)
      if (!row) throw Error('没有找到此项目')
      const old = String(row.original)
      const dir = this.resolve(posix.dirname(old)).entry?.kind === 'dir' ? posix.dirname(old) : CLOUD_ROOT
      return this.transfer(String(row.path), this.free(dir, posix.basename(old)))
    })
  }
  rmdirEmpty(path: string): MoveResult {
    return this.transaction(() => {
      const e = this.editable(path)
      if (e.kind !== 'dir' || e.childCount) throw Error('只能撤销空目录')
      if (this.notes(path).length) throw Error('目录已有笔记，不能撤销新建')
      this.db.prepare('DELETE FROM entries WHERE tenant=? AND path=?').run(this.tenant, path)
      return { ok: true, path }
    })
  }
  readLayout(path: string) {
    this.get(path, 'dir')
    const row = this.db
      .prepare('SELECT layout,rev FROM entries WHERE tenant=? AND path=?')
      .get(this.tenant, path)!
    return {
      document: row.layout ? parseDirectoryLayout(JSON.parse(String(row.layout))) : null,
      revision: row.rev as string | null,
    }
  }
  saveLayouts(writes: LayoutWrite[]): LayoutSaveResult {
    if (!Array.isArray(writes) || writes.length > 128) throw Error('保存请求无效')
    return this.transaction(() => {
      const snapshots = writes.map((w) => {
        const last = this.readLayout(w.path)
        if (last.revision !== w.expectedRevision) throw Error('布局已变化，请刷新重试')
        if (w.document === null && !last.revision) throw Error('没有可还原的布局')
        const snapshot =
          w.document === null
            ? { document: null, revision: null }
            : { document: parseDirectoryLayout(w.document), revision: randomUUID() }
        this.db
          .prepare('UPDATE entries SET layout=?,rev=? WHERE tenant=? AND path=?')
          .run(
            snapshot.document ? JSON.stringify(snapshot.document) : null,
            snapshot.revision,
            this.tenant,
            w.path
          )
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
      .prepare('SELECT csv,csvRev FROM entries WHERE tenant=? AND path=?')
      .get(this.tenant, path)!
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
        .prepare('UPDATE entries SET content=?,mtime=? WHERE tenant=? AND path=?')
        .run(next, Math.max(Date.now(), entry.mtime + 1), this.tenant, path)
      this.quota(0, 0)
      return this.hash(next)
    })
  }
  saveSchema(path: string, schema: CsvSchema, expected: string | null): CsvSchemaResult {
    return this.transaction(() => {
      if (this.readCsv(path).revision !== expected) throw Error('表格配置已变化')
      const revision = randomUUID()
      this.db
        .prepare('UPDATE entries SET csv=?,csvRev=? WHERE tenant=? AND path=?')
        .run(JSON.stringify(parseCsvSchema(schema)), revision, this.tenant, path)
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
