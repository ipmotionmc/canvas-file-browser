import { csvDelimiter, parseCsv, type CsvData } from './csvTable'
import { encodeField } from './csvEdit'

interface Field { raw: string; value: string }
interface Line { fields: Field[]; end: string }
/**
 * A table that keeps how every cell was written. Changing one leaves quotes, leading zeroes and line endings
 * elsewhere as they were. Values never change in place, so an earlier table can be kept for undo.
 */
export interface CsvDoc { name: string; bom: string; header: Line; lines: Line[]; newline: string }

export function openCsv(name: string, text: string): CsvDoc {
  const bom = text.startsWith('﻿') ? '﻿' : '', body = text.slice(bom.length)
  const lines: Line[] = []
  parseCsv(body, csvDelimiter(name), (row, column, from, to) => {
    const line = (lines[row + 1] ??= { fields: [], end: '' })
    const raw = body.slice(from, to)
    line.fields[column] = { raw, value: '' }
    line.end = body.startsWith('\r\n', to) ? '\r\n' : /[\r\n]/.test(body[to] ?? '') ? body[to] : ''
  })
  const data = parseCsv(body, csvDelimiter(name))
  lines.forEach((line, i) => line.fields.forEach((field, c) => { field.value = (i ? data.rows[i - 1] : data.headers)[c] ?? '' }))
  const header = lines.shift() ?? { fields: [], end: '' }
  return { name, bom, header, lines, newline: header.end || '\n' }
}
const width = (doc: CsvDoc) => doc.lines.reduce((n, l) => Math.max(n, l.fields.length), doc.header.fields.length)
export function csvText(doc: CsvDoc) {
  const mark = csvDelimiter(doc.name), line = (l: Line) => l.fields.map((f) => f.raw).join(mark) + l.end
  return doc.bom + (doc.header.fields.length ? line(doc.header) : '') + doc.lines.map(line).join('')
}
export function csvData(doc: CsvDoc): CsvData {
  const n = width(doc), values = (l: Line) => Array.from({ length: n }, (_, i) => l.fields[i]?.value ?? '')
  return { headers: values(doc.header), rows: doc.lines.map(values) }
}

const plain = (doc: CsvDoc, value: string, alone: boolean): Field => {
  if (value.includes('\0')) throw Error('内容包含无效字符')
  // Only a lone empty cell needs quotes, or its line would vanish.
  return { value, raw: value || alone ? encodeField(value, csvDelimiter(doc.name)) : '' }
}
function fill(doc: CsvDoc, line: Line, column: number, value: string): Line {
  const fields = [...line.fields]
  while (fields.length <= column) fields.push({ raw: '', value: '' })
  fields[column] = plain(doc, value, fields.length === 1)
  return { ...line, fields }
}
export function setCells(doc: CsvDoc, cells: { row: number; column: number; value: string }[]): CsvDoc {
  const lines = [...doc.lines]
  for (const { row, column, value } of cells) {
    if (!lines[row] || column < 0 || column >= width(doc)) throw Error('单元格超出表格范围')
    if (lines[row].fields[column]?.value !== value) lines[row] = fill(doc, lines[row], column, value)
  }
  return { ...doc, lines }
}
/** @param rows values by column. Missing ones stay empty. */
export function insertRows(doc: CsvDoc, at: number, rows: string[][]): CsvDoc {
  const n = Math.max(1, width(doc)), lines = [...doc.lines]
  const made = rows.map((row): Line => ({ fields: Array.from({ length: n }, (_, i) => plain(doc, row[i] ?? '', n === 1)), end: doc.newline }))
  lines.splice(at, 0, ...made)
  let header = doc.header
  // A file may end without a line break. Only the last line may keep it that way.
  const ended = (doc.lines.at(-1) ?? doc.header).end !== ''
  if (!header.end && lines.length) header = { ...header, end: doc.newline }
  for (let i = Math.max(0, at - 1); i < lines.length; i++) if (!lines[i].end && i < lines.length - 1) lines[i] = { ...lines[i], end: doc.newline }
  if (!ended && lines.length) lines[lines.length - 1] = { ...lines[lines.length - 1], end: '' }
  return { ...doc, header, lines }
}
export function removeRows(doc: CsvDoc, rows: Iterable<number>): CsvDoc {
  const gone = new Set(rows)
  return { ...doc, lines: doc.lines.filter((_, i) => !gone.has(i)) }
}
const across = (doc: CsvDoc, change: (line: Line, head: boolean) => Field[]): CsvDoc =>
  ({ ...doc, header: { ...doc.header, fields: change(doc.header, true) }, lines: doc.lines.map((l) => ({ ...l, fields: change(l, false) })) })
export function insertColumn(doc: CsvDoc, at: number, name: string): CsvDoc {
  return across(doc, (line, head) => {
    const fields = [...line.fields]
    while (fields.length < at) fields.push({ raw: '', value: '' })
    fields.splice(at, 0, plain(doc, head ? name : '', false))
    return fields
  })
}
export function removeColumn(doc: CsvDoc, at: number): CsvDoc {
  if (width(doc) < 2) throw Error('至少保留一个字段')
  return across(doc, (line) => line.fields.filter((_, i) => i !== at))
}
export function renameColumn(doc: CsvDoc, at: number, name: string): CsvDoc {
  return { ...doc, header: fill(doc, doc.header, at, name) }
}
