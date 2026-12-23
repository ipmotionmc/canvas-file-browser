import { promises as fs } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, basename, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { patchCsv, type CsvEdit } from '@core/csvEdit'
import { decodeText } from '@core/textEncoding'
import { csvDelimiter, isCsv, isImageReference, parseCsv, parseCsvSchema, type CsvAttachment, type CsvSchema, type CsvSchemaResult, type CsvSnapshot } from '@core/csvTable'

const DATA_LIMIT = 8 * 1024 * 1024, SCHEMA_LIMIT = 256 * 1024
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const within = (root: string, path: string) => { const rel = relative(root, path); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\')) }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export class CsvRepository {
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private currentRoot: () => string | null, private assets = 'cfb://') {}
  private async file(path: string) {
    const root = this.currentRoot()
    if (!root || typeof path !== 'string' || !isCsv(path)) throw new Error('请选择当前素材库内的 CSV / TSV 文件')
    const [base, file] = await Promise.all([fs.realpath(root), fs.realpath(path)])
    if (!within(base, file) || !(await fs.stat(file)).isFile() || root !== this.currentRoot()) throw new Error('表格不在当前素材库中')
    return { root, base, path: file }
  }
  private async schemaText(path: string) {
    try {
      const stat = await fs.lstat(path)
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('字段配置必须是普通 JSON 文件')
      if (stat.size > SCHEMA_LIMIT) throw new Error('字段配置超过 256 KB')
      return await fs.readFile(path, 'utf8')
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  }
  async read(path: string): Promise<CsvSnapshot> {
    const file = await this.file(path)
    const stat = await fs.stat(file.path)
    if (stat.size > DATA_LIMIT) throw new Error('表格视图支持 8 MB 以内的 CSV，请使用原文查看此文件')
    const bytes = await fs.readFile(file.path)
    const text = decodeText(bytes)
    const contentRevision = bytes.equals(Buffer.from(bytes.toString('utf8'))) ? hash(bytes.toString('utf8')) : undefined
    if (text === null) throw new Error('无法将此文件解码为 CSV 文本')
    const data = parseCsv(text, csvDelimiter(path))
    let schema: CsvSchema = { version: 1, columns: [] }, revision: string | null = null, schemaError: string | undefined
    try { const raw = await this.schemaText(file.path + '.schema.json'); if (raw !== null) { revision = hash(raw); schema = parseCsvSchema(JSON.parse(raw)) } }
    catch (error) { schemaError = '字段配置未读取：' + errorText(error) }
    return { text, data, schema, revision, schemaError, contentRevision }
  }
  edit(path: string, edit: CsvEdit, expected: string) {
    const job = this.tail.then(async () => {
      const file = await this.file(path)
      if (!isCsv(file.path) || file.path !== resolve(file.base, relative(resolve(file.root), resolve(path)))) throw Error('请打开表格原件再编辑')
      const before = await fs.stat(file.path, { bigint: true })
      if (before.size > DATA_LIMIT) throw Error('表格超过 8 MB')
      const bytes = await fs.readFile(file.path)
      const raw = bytes.toString('utf8')
      if (!bytes.equals(Buffer.from(raw))) throw Error('请先将表格转为 UTF-8 编码')
      const conflict = '表格已被其他窗口或 Agent 修改，请刷新后重试'
      if (hash(raw) !== expected) throw Error(conflict)
      const next = patchCsv(path, raw, edit)
      const temporary = join(dirname(file.path), '.csv-' + randomUUID() + '.tmp')
      const handle = await fs.open(temporary, 'wx', Number(before.mode & 0o777n))
      try {
        try { await handle.writeFile(next) } finally { await handle.close() }
        const current = await this.file(path)
        const after = await fs.stat(current.path, { bigint: true })
        if (file.root !== this.currentRoot() || file.path !== current.path || before.dev !== after.dev ||
            before.ino !== after.ino || before.ctimeNs !== after.ctimeNs) throw Error(conflict)
        await fs.rename(temporary, file.path)
        return hash(next)
      } finally { await fs.unlink(temporary).catch(() => {}) }
    })
    this.tail = job.catch(() => {})
    return job
  }
  save(path: string, schema: CsvSchema, expectedRevision: string | null): Promise<CsvSchemaResult> {
    const job = this.tail.then(() => this.write(path, schema, expectedRevision))
    this.tail = job.catch(() => {})
    return job
  }
  private async write(path: string, value: CsvSchema, expectedRevision: string | null): Promise<CsvSchemaResult> {
    let temporary: string | undefined
    try {
      const file = await this.file(path), schemaPath = file.path + '.schema.json'
      const schema = parseCsvSchema(value), before = await this.schemaText(schemaPath)
      if (before !== null) parseCsvSchema(JSON.parse(before))
      if ((before === null ? null : hash(before)) !== expectedRevision) throw new Error('字段配置已被其他窗口或 Agent 修改，请刷新后重试')
      const after = JSON.stringify(schema, null, 2) + '\n'
      if (Buffer.byteLength(after) > SCHEMA_LIMIT) throw new Error('字段配置超过 256 KB')
      temporary = join(dirname(file.path), `.${basename(file.path)}-${randomUUID()}.tmp`)
      await fs.writeFile(temporary, after, { flag: 'wx' })
      if (file.root !== this.currentRoot() || await this.schemaText(schemaPath) !== before) throw new Error('文件夹或字段配置已变化，请刷新后重试')
      await fs.rename(temporary, schemaPath)
      return { ok: true, revision: hash(after) }
    } catch (error) { return { ok: false, error: errorText(error) } }
    finally { if (temporary) await fs.unlink(temporary).catch(() => {}) }
  }
  async attachments(path: string, references: string[]): Promise<CsvAttachment[]> {
    const file = await this.file(path)
    if (!Array.isArray(references) || references.length > 500 || references.some(r => typeof r !== 'string' || r.length > 4096)) throw new Error('附件列表无效')
    return Promise.all(references.map(async reference => {
      try {
        if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(reference) || !isImageReference(reference)) throw new Error('请使用相对于 CSV 的本地图片路径')
        const path = await fs.realpath(resolve(dirname(file.path), reference.replace(/\\/g, '/')))
        if (!within(file.base, path)) throw new Error('图片不在当前素材库内')
        const stat = await fs.stat(path)
        if (!stat.isFile()) throw new Error('附件不是文件')
        const displayPath = join(file.root, relative(file.base, path))
        const url = this.assets + 'local/' + encodeURIComponent(displayPath) + '?v=' + encodeURIComponent(`${stat.mtimeMs}:${stat.size}`)
        return { reference, path: displayPath, url }
      } catch (error) { return { reference, error: (error as NodeJS.ErrnoException).code === 'ENOENT' ? '图片未找到' : errorText(error) } }
    }))
  }
}
