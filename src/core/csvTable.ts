/** Small, native delimited files. No database or vendor-specific document format. */
export type CsvFieldType = 'text' | 'number' | 'percent' | 'date' | 'checkbox' | 'singleSelect' | 'multiSelect' | 'url' | 'attachment' | 'link'
export const CSV_FIELD_LABELS: Record<CsvFieldType, string> = { text: '文本', number: '数字', percent: '进度', date: '日期', checkbox: '勾选', singleSelect: '单选', multiSelect: '多选', url: '链接', attachment: '附件', link: '关联' }
export const CSV_FIELD_SYMBOLS: Record<CsvFieldType, string> = { text: 'Aa', number: '#', percent: '%', date: '◷', checkbox: '✓', singleSelect: '●', multiSelect: '≡', url: '↗', attachment: '▧', link: '⇄' }
export interface CsvField { name: string; occurrence?: number; type: CsvFieldType; options?: string[]; width?: number }
export interface CsvSchema { version: 1; columns: CsvField[] }
export interface CsvData { headers: string[]; rows: string[][]; warning?: string }
export interface CsvColumn extends CsvField { index: number; label: string; inferred: boolean }
export interface CsvSnapshot { contentRevision?: string; text: string; data: CsvData; schema: CsvSchema; revision: string | null; schemaError?: string }
export type CsvSchemaResult = { ok: true; revision: string } | { ok: false; error: string }
export interface CsvAttachment { reference: string; path?: string; url?: string; error?: string }

export const isCsv = (name: string) => /\.(csv|tsv)$/i.test(name)
export const csvDelimiter = (name: string) => /\.tsv$/i.test(name) ? '\t' : ','

/** RFC-style quotes, embedded newlines, BOM, CRLF and trailing empty fields. */
export function parseCsv(text: string, delimiter = ',', visit?: (row: number, column: number, from: number, to: number) => void): CsvData {
  text = text.replace(/^\uFEFF/, '')
  if (!text.length) return { headers: [], rows: [] }
  const records: string[][] = []
  let row: string[] = [], field = '', quoted = false, closed = false, recordStarted = false
  let start = 0, i = 0
  const cell = () => { visit?.(records.length - 1, row.length, start, i); start = i + 1; row.push(field); field = ''; closed = false }
  const record = () => { cell(); records.push(row); row = []; recordStarted = false }
  for (; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++ } else { quoted = false; closed = true } }
      else field += c
      continue
    }
    if (c === delimiter) { cell(); recordStarted = true; continue }
    if (c === '\r' || c === '\n') { record(); if (c === '\r' && text[i + 1] === '\n') { i++; start++ } continue }
    if (closed) { if (c === ' ' || c === '\t') continue; throw new Error(`第 ${records.length + 1} 条记录的引号后有无效字符`) }
    if (c === '"' && !field) { quoted = true; recordStarted = true; continue }
    field += c; recordStarted = true
  }
  if (quoted) throw new Error('CSV 中有未闭合的双引号，请先检查原文件')
  if (recordStarted || row.length || field || closed) record()
  const headers = records.shift() ?? []
  const width = records.reduce((n, r) => Math.max(n, r.length), headers.length)
  const warning = records.some(r => r.length !== headers.length) ? '部分记录的列数与表头不同，额外数据仍完整显示。' : undefined
  while (headers.length < width) headers.push('')
  return { headers, rows: records.map(r => Array.from({ length: width }, (_, i) => r[i] ?? '')), warning }
}

/** Multi values use | or a JSON string array; commas remain normal text. */
export function csvValues(value: string): string[] {
  if (!value.trim()) return []
  if (value.trim().startsWith('[')) {
    try { const parsed = JSON.parse(value); if (Array.isArray(parsed) && parsed.every(v => typeof v === 'string')) return parsed.map(v => v.trim()).filter(Boolean) } catch { /* Preserve the original value below. */ }
  }
  return value.split('|').map(v => v.trim()).filter(Boolean)
}

const imagePath = /\.(png|jpe?g|webp|gif|bmp|svg|avif|heic|tiff?)$/i
export const isImageReference = (value: string) => imagePath.test(value.trim())
const plainNumber = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i
export const isCsvNumber = (value: string) => plainNumber.test(value.trim()) && Number.isFinite(Number(value)) && value.replace(/\D/g, '').length <= 15

const clipPath = /\.(mp4|mov|m4v|webm|mp3|wav|m4a|aac|flac|ogg)$/i
/** A path to a picture, clip or recording. */
export const isMediaReference = (value: string) => isImageReference(value) || clipPath.test(value.trim())
const checks = /^(?:true|false|yes|no|是|否|✓|✔|✗|✘|√|×|☑|☐)$/i
export const isChecked = (value: string) => /^(?:true|yes|是|✓|✔|√|☑)$/i.test(value.trim())
const dates = /^\d{4}(?:[-/.]\d{1,2}[-/.]\d{1,2}|年\d{1,2}月\d{1,2}日)(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

/** A record of another table: its file relative to this one, then # and the number or name of the record. */
export interface CsvLink { file: string; key: string }
export function csvLink(value: string): CsvLink | undefined {
  const m = /^([^#|]+\.(?:csv|tsv))#(.+)$/is.exec(value.trim())
  return m ? { file: m[1].trim().replace(/\\/g, '/'), key: m[2].trim() } : undefined
}

/** A choice is a word or two: at most 12 Chinese characters or 24 letters, without the marks of a sentence or a path.
 * Anything longer is something somebody wrote, and stays text whatever the column is called. */
const isLabel = (value: string) => value.replace(/[^\x00-\xff]/g, '--').length <= 24 && !/[\n，。！？；,.!?;:：/\\]/.test(value)
/** A long value or two does not change what the rest of the column is. */
const mostly = (values: string[], test: (value: string) => boolean) => values.filter(v => !test(v)).length * 10 <= values.length
/** A few short values that repeat read as labels. Sentences, names and numbers do not. */
function looksLikeLabels(values: string[]) {
  const kinds = new Set(values.map(v => v.trim()))
  return values.length >= 4 && kinds.size < values.length && kinds.size <= Math.max(2, Math.min(12, values.length / 2)) &&
    [...kinds].every(isLabel)
}
/** A file, or a record of one: 角色/阿宁.png, 角色.csv#R01. */
const namesFile = (value: string) => /^[^\n，。！？；|]+\.[a-z0-9]{2,5}(?:#.+)?$/i.test(value)
/** Several items in one cell. In a column of dialogue a | now and then is only a character of the text, so a list
 * uses it in more than the odd cell, and nearly every part reads as a label or names a file. */
function looksLikeLists(values: string[]) {
  const listed = (value: string) => /^\s*\["/.test(value) && csvValues(value).join() !== value.trim()
  const several = values.filter(v => v.includes('|') || listed(v)).length
  return several > 0 && several * 20 >= values.length &&
    mostly(values, v => listed(v) || csvValues(v).every(part => isLabel(part) || namesFile(part)))
}

/** The type follows from the content. A column name only decides where the content leaves it open. */
export function inferField(name: string, values: string[]): CsvFieldType {
  const nonempty = values.filter(v => v.trim()), every = (test: (v: string) => boolean) => nonempty.length > 0 && nonempty.every(test)
  if (every(v => csvValues(v).length > 0 && csvValues(v).every(csvLink))) return 'link'
  if (/附件|图片|参考图|缩略图|attachment|image|photo/i.test(name) || every(v => csvValues(v).every(isMediaReference) && csvValues(v).length > 0)) return 'attachment'
  if (every(v => /^https?:\/\/\S+$/i.test(v.trim()))) return 'url'
  if ((/标签|多选|tags/i.test(name) && mostly(nonempty, v => csvValues(v).every(isLabel))) || looksLikeLists(nonempty)) return 'multiSelect'
  if (every(isCsvNumber)) return 'number'
  if (every(v => /^[+-]?\d+(?:\.\d+)?%$/.test(v.trim()))) return 'percent'
  if (every(v => dates.test(v.trim()))) return 'date'
  if (every(v => checks.test(v.trim()))) return 'checkbox'
  if ((/^(状态|优先级|类型|单选|status|priority|type)$/i.test(name.trim()) && mostly(nonempty, isLabel)) || (!/^(镜号|镜头号|编号|序号|名称|标题|姓名|shot|id|name|title)$/i.test(name.trim()) && looksLikeLabels(nonempty))) return 'singleSelect'
  return 'text'
}

export function csvColumns(data: CsvData, schema: CsvSchema): CsvColumn[] {
  const seen = new Map<string, number>()
  return data.headers.map((name, index) => {
    const occurrence = seen.get(name) ?? 0; seen.set(name, occurrence + 1)
    const explicit = schema.columns.find(c => c.name === name && (c.occurrence ?? 0) === occurrence)
    const values = data.rows.map(r => r[index] ?? '')
    const type = explicit?.type ?? inferField(name, values)
    const options = [...new Set([...(explicit?.options ?? []), ...values.flatMap(v => type === 'multiSelect' ? csvValues(v) : v ? [v] : [])])]
    return { name, occurrence, type, width: explicit?.width, options: type === 'singleSelect' || type === 'multiSelect' ? options : undefined, index, label: name || `未命名列 ${index + 1}`, inferred: !explicit }
  })
}

export function parseCsvSchema(value: unknown): CsvSchema {
  const schema = value as CsvSchema
  if (!schema || schema.version !== 1 || !Array.isArray(schema.columns) || schema.columns.length > 500) throw new Error('字段配置格式无效，需要 version: 1 和 columns 数组')
  const keys = new Set<string>()
  return { version: 1, columns: schema.columns.map(field => {
    if (!field || typeof field.name !== 'string' || field.name.length > 1000 || !Object.hasOwn(CSV_FIELD_LABELS, field.type)) throw new Error('字段名称或类型无效')
    const occurrence = field.occurrence ?? 0
    if (!Number.isInteger(occurrence) || occurrence < 0 || occurrence > 500) throw new Error('重复字段序号无效')
    const key = JSON.stringify([field.name, occurrence])
    if (keys.has(key)) throw new Error('字段配置重复'); keys.add(key)
    if (field.options && (!Array.isArray(field.options) || field.options.length > 500 || field.options.some(v => typeof v !== 'string' || v.length > 1000))) throw new Error('选项列表无效')
    if (field.width !== undefined && (!Number.isFinite(field.width) || field.width < 90 || field.width > 800)) throw new Error('列宽需要在 90–800 之间')
    return { name: field.name, type: field.type, ...(occurrence ? { occurrence } : {}), ...(field.options ? { options: [...new Set(field.options)] } : {}), ...(field.width ? { width: field.width } : {}) }
  }) }
}

export const CSV_TAG_COLORS = ['#a6cbb9', '#b8b0db', '#d7ba89', '#92bdde', '#d2a2ab', '#97c8c8']
export function csvTagColor(value: string) {
  let hash = 0
  for (const ch of value) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return CSV_TAG_COLORS[hash % CSV_TAG_COLORS.length]
}
