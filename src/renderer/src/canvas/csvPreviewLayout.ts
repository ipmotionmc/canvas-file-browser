import type { CsvColumn, CsvData } from '@core/csvTable'

export interface CsvPreviewRow { top: number; height: number; cells: string[][] }
export interface CsvPreviewLayout {
  fontSize: number; lineHeight: number; padding: number; headerHeight: number; numberWidth: number
  columns: { left: number; width: number }[]; rows: CsvPreviewRow[]; contentHeight: number
}

/** Preserve explicit breaks and wrap long words/Chinese without dropping characters. */
export function wrapCsvPreviewText(value: string, width: number, measure: (text: string) => number): string[] {
  const result: string[] = []
  for (const paragraph of value.split(/\r\n|\r|\n/)) {
    let line = ''
    for (const character of paragraph) {
      const next = line + character
      if (line && measure(next) > width) { result.push(line); line = character }
      else line = next
    }
    result.push(line)
  }
  return result
}

/** Fit the preview's rows into the saved card, using content-driven row heights. */
export function layoutCsvPreview(data: CsvData, columns: CsvColumn[], width: number, height: number, measure: (text: string, fontSize: number) => number): CsvPreviewLayout {
  const numberWidth = width * .055
  const weights = columns.map(column => {
    if (column.width) return column.width
    if (column.type === 'number') return 105
    if (column.type === 'attachment') return 210
    if (column.type !== 'text') return 150
    const longest = Math.max(column.label.length, ...data.rows.slice(0, 8).map(row => (row[column.index] ?? '').length))
    return longest <= 8 ? 95 : longest <= 24 ? 155 : 255
  })
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let left = numberWidth
  const positions = weights.map(weight => {
    const columnWidth = (width - numberWidth) * weight / total
    const position = { left, width: columnWidth }; left += columnWidth
    return position
  })
  const hasImages = columns.some(column => column.type === 'attachment')
  const atSize = (fontSize: number): CsvPreviewLayout => {
    const lineHeight = fontSize * 1.5, padding = fontSize * .65, headerHeight = fontSize * 2.4
    let top = headerHeight
    const rows = data.rows.slice(0, 8).map(row => {
      const cells = columns.map((column, index) => {
        const value = row[column.index] ?? ''
        return column.type === 'text' || column.type === 'number'
          ? wrapCsvPreviewText(value, Math.max(.1, positions[index].width - padding * 2), text => measure(text, fontSize))
          : [value]
      })
      const lines = Math.max(1, ...cells.map(cell => cell.length))
      const rowHeight = Math.max(fontSize * (hasImages ? 5.4 : 2.4), lines * lineHeight + padding * 2)
      const result = { top, height: rowHeight, cells }; top += rowHeight
      return result
    })
    return { fontSize, lineHeight, padding, headerHeight, numberWidth, columns: positions, rows, contentHeight: top }
  }
  const preferred = Math.max(.1, Math.min(12, width / 64))
  let result = atSize(preferred)
  if (result.contentHeight > height) {
    let low = 0, high = preferred
    // A smaller font both reduces line height and fits more characters per line.
    for (let i = 0; i < 10; i++) {
      const middle = (low + high) / 2, candidate = atSize(middle)
      if (candidate.contentHeight <= height) { low = middle; result = candidate }
      else high = middle
    }
  }
  return result
}
