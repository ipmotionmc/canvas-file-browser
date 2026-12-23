import type { BoardColors } from '@core/skins'
import { csvLink, csvTagColor, csvValues, CSV_FIELD_SYMBOLS } from '@core/csvTable'
import type { TextDoc } from './text'
import { layoutCsvPreview, type CsvPreviewLayout } from './csvPreviewLayout'

const layouts = new WeakMap<TextDoc, Map<string, CsvPreviewLayout>>()

/** Zoomed-out table rendering shares field semantics with the focused HTML table. */
export function drawCsvPreview(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, doc: TextDoc, x: number, y: number, width: number, height: number, colors?: BoardColors) {
  const data = doc.table!
  const columns = doc.tableColumns.slice(0, 7)
  if (!columns.length) {
    ctx.fillStyle = colors?.body ?? '#8ca9ad'; ctx.font = `${Math.max(8, Math.min(13, width / 20))}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('空表格', x + width / 2, y + height / 2); return
  }
  if (width <= 0 || height <= 0) return
  let cache = layouts.get(doc)
  if (!cache) { cache = new Map(); layouts.set(doc, cache) }
  const key = `${width}:${height}`
  let layout = cache.get(key)
  if (!layout) {
    let lastFont = 0
    layout = layoutCsvPreview(data, columns, width, height, (text, fontSize) => {
      if (fontSize !== lastFont) { ctx.font = `${fontSize}px "PingFang SC",sans-serif`; lastFont = fontSize }
      return ctx.measureText(text).width
    })
    cache.set(key, layout)
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
  }
  const { fontSize: fs, headerHeight: headerH, numberWidth: numberW, lineHeight, padding } = layout
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip()
  ctx.fillStyle = colors ? colors.paper : '#1c272d'; ctx.fillRect(x, y, width, height)
  ctx.fillStyle = colors ? colors.table : '#2a3c42'; ctx.fillRect(x, y, width, headerH)
  ctx.font = `${fs}px "PingFang SC",sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
  const positions = columns.map((column, index) => {
    const w = layout.columns[index].width, pos = { x: x + layout.columns[index].left, w }
    ctx.save(); ctx.beginPath(); ctx.rect(pos.x + 3, y, w - 5, headerH); ctx.clip(); ctx.fillStyle = colors ? colors.tableInk : '#b9d0d2'
    if (width >= 170) ctx.fillText(`${CSV_FIELD_SYMBOLS[column.type]} ${column.label}`, pos.x + 5, y + headerH / 2)
    ctx.restore(); return pos
  })
  for (let r = 0; r < layout.rows.length; r++) {
    const row = layout.rows[r], top = y + row.top, rowH = row.height
    ctx.fillStyle = colors ? (r % 2 ? colors.stripe : colors.paper) : r % 2 ? '#1f2d32' : '#1b282e'; ctx.fillRect(x, top, width, rowH)
    if (width >= 240) { ctx.fillStyle = colors ? colors.body : '#66818c'; ctx.fillText(String(r + 1), x + numberW * .3, top + rowH / 2) }
    columns.forEach((column, c) => {
      const pos = positions[c], value = data.rows[r][column.index] ?? ''
      ctx.save(); ctx.beginPath(); ctx.rect(pos.x, top, pos.w, rowH); ctx.clip()
      if (column.type === 'attachment' && value) {
        const references = csvValues(value)
        const image = doc.tableImages.get(references[0])
        if (image) {
          const k = Math.min(Math.max(.1, pos.w - padding * 2) / image.width, Math.max(.1, rowH - padding * 2) / image.height)
          ctx.drawImage(image, pos.x + padding, top + (rowH - image.height * k) / 2, image.width * k, image.height * k)
        } else { ctx.fillStyle = colors?.tableInk ?? '#799b94'; ctx.fillText('▧ ' + (references[0]?.split(/[/\\]/).at(-1) ?? ''), pos.x + 5, top + rowH / 2) }
      } else if (column.type === 'singleSelect' || column.type === 'multiSelect' || column.type === 'link') {
        let tx = pos.x + 5
        for (const tag of (column.type === 'singleSelect' ? [value] : csvValues(value)).map(v => column.type === 'link' ? csvLink(v)?.key ?? v : v).filter(Boolean).slice(0, 2)) {
          const color = csvTagColor(tag), w = Math.min(pos.w - 10, ctx.measureText(tag).width + 9)
          ctx.fillStyle = color + '24'; ctx.fillRect(tx, top + (rowH - fs - 7) / 2, w, fs + 7)
          ctx.fillStyle = color; if (width >= 170) ctx.fillText(tag, tx + 4, top + rowH / 2)
          tx += w + 4
        }
      } else {
        ctx.fillStyle = colors ? colors.body : column.type === 'number' ? '#c9bc92' : '#a8bdc4'
        if (width >= 170) {
          ctx.textBaseline = 'top'
          row.cells[c].forEach((line, index) => ctx.fillText(line, pos.x + padding, top + padding + index * lineHeight))
        }
        else if (value) { ctx.globalAlpha = .35; ctx.fillRect(pos.x + 4, top + rowH * .46, Math.min(pos.w - 8, Math.max(4, value.length * 2)), 2); ctx.globalAlpha = 1 }
      }
      ctx.restore()
    })
    ctx.strokeStyle = colors ? colors.border : '#34454b'; ctx.lineWidth = .7; ctx.beginPath(); ctx.moveTo(x, top + rowH); ctx.lineTo(x + width, top + rowH); ctx.stroke()
  }
  ctx.strokeStyle = colors ? colors.border : '#3b5057'; ctx.lineWidth = .7
  for (const pos of positions) { ctx.beginPath(); ctx.moveTo(pos.x, y); ctx.lineTo(pos.x, y + height); ctx.stroke() }
  ctx.restore()
}
