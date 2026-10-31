import { csvTagColor, csvValues, CSV_FIELD_SYMBOLS } from '@core/csvTable'
import type { TextDoc } from './text'

/** Zoomed-out table rendering shares field semantics with the focused HTML table. */
export function drawCsvPreview(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, doc: TextDoc, x: number, y: number, width: number, height: number) {
  const data = doc.table!
  const columns = doc.tableColumns.slice(0, 7)
  if (!columns.length) {
    ctx.fillStyle = '#8ca9ad'; ctx.font = `${Math.max(8, Math.min(13, width / 20))}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('空表格', x + width / 2, y + height / 2); return
  }
  const weights = columns.map(c => c.type === 'text' ? 1.7 : c.type === 'number' ? .7 : c.type === 'attachment' ? 1.4 : 1)
  const total = weights.reduce((a, b) => a + b, 0), numberW = width * .055
  const fs = Math.max(5, Math.min(12, width / 64)), headerH = Math.min(29, Math.max(12, height * .1))
  const hasImages = columns.some(c => c.type === 'attachment')
  const rowH = Math.max(fs * 2.4, Math.min(hasImages ? 65 : 40, (height - headerH) / Math.min(8, Math.max(data.rows.length, 1))))
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip()
  ctx.fillStyle = '#1c272d'; ctx.fillRect(x, y, width, height)
  ctx.fillStyle = '#2a3c42'; ctx.fillRect(x, y, width, headerH)
  ctx.font = `${fs}px "PingFang SC",sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
  let left = x + numberW
  const positions = columns.map((column, index) => {
    const w = (width - numberW) * weights[index] / total, pos = { x: left, w }; left += w
    ctx.save(); ctx.beginPath(); ctx.rect(pos.x + 3, y, w - 5, headerH); ctx.clip(); ctx.fillStyle = '#b9d0d2'
    if (width >= 170) ctx.fillText(`${CSV_FIELD_SYMBOLS[column.type]} ${column.label}`, pos.x + 5, y + headerH / 2)
    ctx.restore(); return pos
  })
  for (let r = 0; r < data.rows.length && r < 8 && headerH + r * rowH < height; r++) {
    const top = y + headerH + r * rowH
    ctx.fillStyle = r % 2 ? '#1f2d32' : '#1b282e'; ctx.fillRect(x, top, width, rowH)
    if (width >= 240) { ctx.fillStyle = '#66818c'; ctx.fillText(String(r + 1), x + numberW * .3, top + rowH / 2) }
    columns.forEach((column, c) => {
      const pos = positions[c], value = data.rows[r][column.index] ?? ''
      ctx.save(); ctx.beginPath(); ctx.rect(pos.x + 3, top + 1, pos.w - 6, rowH - 2); ctx.clip()
      if (column.type === 'attachment' && value) {
        const references = csvValues(value)
        const image = doc.tableImages.get(references[0])
        if (image) {
          const k = Math.min((pos.w - 12) / image.width, (rowH - 8) / image.height)
          ctx.drawImage(image, pos.x + 6, top + (rowH - image.height * k) / 2, image.width * k, image.height * k)
        } else { ctx.fillStyle = '#799b94'; ctx.fillText('▧ ' + (references[0]?.split(/[/\\]/).at(-1) ?? ''), pos.x + 5, top + rowH / 2) }
      } else if (column.type === 'singleSelect' || column.type === 'multiSelect') {
        let tx = pos.x + 5
        for (const tag of (column.type === 'singleSelect' ? [value] : csvValues(value)).filter(Boolean).slice(0, 2)) {
          const color = csvTagColor(tag), w = Math.min(pos.w - 10, ctx.measureText(tag).width + 9)
          ctx.fillStyle = color + '24'; ctx.fillRect(tx, top + (rowH - fs - 7) / 2, w, fs + 7)
          ctx.fillStyle = color; if (width >= 170) ctx.fillText(tag, tx + 4, top + rowH / 2)
          tx += w + 4
        }
      } else {
        ctx.fillStyle = column.type === 'number' ? '#c9bc92' : '#a8bdc4'
        if (width >= 170) ctx.fillText(value.replace(/\r?\n/g, ' '), pos.x + 5, top + rowH / 2)
        else if (value) { ctx.globalAlpha = .35; ctx.fillRect(pos.x + 4, top + rowH * .46, Math.min(pos.w - 8, Math.max(4, value.length * 2)), 2); ctx.globalAlpha = 1 }
      }
      ctx.restore()
    })
    ctx.strokeStyle = '#34454b'; ctx.lineWidth = .7; ctx.beginPath(); ctx.moveTo(x, top + rowH); ctx.lineTo(x + width, top + rowH); ctx.stroke()
  }
  ctx.strokeStyle = '#3b5057'; ctx.lineWidth = .7
  for (const pos of positions) { ctx.beginPath(); ctx.moveTo(pos.x, y); ctx.lineTo(pos.x, y + height); ctx.stroke() }
  ctx.restore()
}
