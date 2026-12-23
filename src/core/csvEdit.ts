import { csvDelimiter, parseCsv } from './csvTable'

export interface CsvEdit {
  row: number
  column: number
  values: string[][]
}

export function encodeField(value: string, delimiter: string) {
  return value.includes(delimiter) || /["\n\r]/.test(value) || !value.length
    ? '"' + value.replaceAll('"', '""') + '"'
    : value
}

export function clipboardRows(text: string) {
  const parsed = parseCsv(text, '\t')
  if (parsed.warning) throw Error('粘贴的行宽不一致，请检查表格')
  return parsed.headers.length ? [parsed.headers, ...parsed.rows] : []
}

export function copyRows(rows: string[][]) {
  return rows.map((row) => row.map((v) => encodeField(v, '\t')).join('\t')).join('\n')
}

// Replace only requested byte-equivalent UTF-8 field ranges, leaving untouched
// escapes, leading zeroes, line endings and original row order intact.
export function patchCsv(name: string, original: string, edit: CsvEdit) {
  const { row, column, values } = edit
  const width = values?.[0]?.length
  if (
    !Number.isSafeInteger(row) ||
    row < 0 ||
    !Number.isSafeInteger(column) ||
    column < 0 ||
    !Array.isArray(values) ||
    !width ||
    values.length > 1000 ||
    values.length * width > 20000 ||
    values.some(
      (r) => !Array.isArray(r) || r.length !== width || r.some((v) => typeof v !== 'string' || v.includes('\0'))
    )
  )
    throw Error('请一次编辑最多 1000 行、20000 个单元格的矩形区域')
  const delimiter = csvDelimiter(name)
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = original.slice(bom.length)
  const parts: string[] = [bom]
  let pos = 0,
    eol = '\n'
  const data = parseCsv(text, delimiter, (r, c, start, end) => {
    if (r === -1 && /[\r\n]/.test(text[end] ?? '')) eol = text.startsWith('\r\n', end) ? '\r\n' : text[end]
    if (r < row || r >= row + values.length || c < column || c >= column + width) return
    parts.push(text.slice(pos, start), encodeField(values[r - row][c - column], delimiter))
    pos = end
  })
  if (data.warning || !data.headers.length) throw Error('请先补齐表头和各行列数再编辑')
  if (row > data.rows.length || column + width > data.headers.length)
    throw Error('粘贴区域越过表格边界，请检查起始单元格和列数')
  if ((row + values.length) * data.headers.length > 2_000_000 && row + values.length > data.rows.length)
    throw Error('追加后表格过大')
  parts.push(text.slice(pos))
  const ended = /[\r\n]$/.test(text)
  for (let r = data.rows.length; r < row + values.length; r++) {
    if (!ended) parts.push(eol)
    const cells = Array<string>(data.headers.length).fill('')
    for (let c = 0; c < width; c++) cells[column + c] = encodeField(values[r - row][c], delimiter)
    parts.push(cells.join(delimiter))
    if (ended) parts.push(eol)
  }
  const output = parts.join('')
  if (new TextEncoder().encode(output).length > 8 * 1024 * 1024) throw Error('保存后表格超过 8 MB')
  return output
}
