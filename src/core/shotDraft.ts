import { csvValues, isImageReference, isMediaReference, type CsvColumn } from './csvTable'

/** Text, pictures and settings read from a table, before they become a seed. Also used inside the table plugin. */
export interface ShotDraft { kind: 'image' | 'video'; text: string; refs: string[]; title: string; duration: number; aspectRatio: string }

export const shotHeader = /^(镜号|镜头号|编号|序号|shot(?: id)?|id)$/i
export type ShotRow = { index: number; cells: string[] }
export function shotSeconds(columns: CsvColumn[], row: ShotRow) {
  const field = columns.find((c) => /^(时长(?:[（(]秒[）)])?|秒数|duration)$/i.test(c.name.trim()))
  const value = field && row.cells[field.index]?.trim()
  return value ? Number(value.replace(/\s*(秒|s)$/i, '')) : undefined
}
function fields(preset: boolean, kind: 'image' | 'video', columns: CsvColumn[], row: ShotRow) {
  const value = (pattern: RegExp) => columns.find((c) => pattern.test(c.name.trim()) && row.cells[c.index]?.trim())
  const get = (pattern: RegExp) => row.cells[value(pattern)?.index ?? -1]?.trim() ?? ''
  const description = !preset
    ? ''
    : get(kind === 'image' ? /^(生图提示词|图片提示词|image prompt)$/i : /^(视频提示词|运镜提示词|video prompt)$/i) ||
      get(/^(提示词|prompt)$/i) ||
      get(/^(画面|画面描述|画面内容|镜头描述|描述|内容|场景|description|visual)$/i)
  const picks = description
    ? undefined
    : columns.filter((c) => row.cells[c.index]?.trim()).map((c) => material(row.index, c, row.cells[c.index]))
  return { description, picks, get }
}
export function shotImages(columns: CsvColumn[], row: ShotRow, kind: 'image' | 'video' = 'image', preset = false) {
  const { picks } = fields(preset, kind, columns, row)
  if (picks) return materialImages(picks)
  return [
    ...new Set(
      columns.flatMap((c) =>
        c.type === 'attachment' && !/成品|结果|输出|output|result/i.test(c.name)
          ? csvValues(row.cells[c.index] ?? '').filter((v) => !isMediaReference(v) || isImageReference(v))
          : []
      )
    ),
  ]
}

export function shotDraft(
  kind: 'image' | 'video',
  columns: CsvColumn[],
  row: ShotRow,
  preset = false
): ShotDraft {
  const { get, description, picks } = fields(preset, kind, columns, row)
  if (picks) return materialDraft(kind, picks, '创作-' + String(row.index + 1).padStart(3, '0'))
  const shot = get(shotHeader) || String(row.index + 1).padStart(3, '0')
  const title = ('镜头-' + shot).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80)
  const refs = shotImages(columns, row, kind, preset)
  const parts = [description]
  for (const c of columns) {
    if (
      !/^(景别|构图|光线|光影|风格|色调|机位)$/.test(c.name.trim()) &&
      !(kind === 'video' && /^(运镜|镜头运动|声音|音效|台词|旁白|对白|camera)$/i.test(c.name.trim()))
    )
      continue
    const text = row.cells[c.index]?.trim()
    if (text && text !== description) parts.push(c.name + ' · ' + text)
  }
  const duration = shotSeconds(columns, row) ?? 8
  if (kind === 'video' && (!Number.isInteger(duration) || duration < 5 || duration > 15))
    throw Error('视频时长需为 5–15 的整数秒')
  const aspectRatio = get(/^(画幅|宽高比|比例|aspect ratio)$/i).replace('：', ':') || '16:9'

  return { kind, text: parts.join('\n'), refs, title, duration, aspectRatio }
}

export type Material = { row: number; column: number; value: string; image: boolean }
export function material(row: number, column: CsvColumn, value: string): Material {
  const values = csvValues(value)
  return {
    row,
    column: column.index,
    value,
    image: values.length > 0 && values.every((v) => /\.(png|jpe?g|webp)$/i.test(v)),
  }
}
export function materialImages(picks: Material[]) {
  return [...new Set(picks.flatMap((p) => (p.image ? csvValues(p.value) : [])))]
}
export function materialDraft(
  kind: 'image' | 'video',
  picks: Material[],
  title = '自由创作'
): ShotDraft {
  const refs = materialImages(picks)
  const text = picks
    .filter((p) => !p.image)
    .map((p) => p.value.trim())
    .filter(Boolean)
    .join('\n')
  if (!text && !refs.length) throw Error('请先选取文字或图片')
  return { kind, text, refs, title, duration: 8, aspectRatio: '16:9' }
}
