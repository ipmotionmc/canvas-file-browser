import storyboard from '../../plugins/table/presets/storyboard.json' with { type: 'json' }
import { namesField, type DraftPreset } from './draftPreset'
import { csvValues, isImageReference, isMediaReference, type CsvColumn } from './csvTable'

/** Text, pictures and settings read from a table, before they become a seed. Also used inside the table plugin. */
export interface ShotDraft { kind: 'image' | 'video'; text: string; refs: string[]; title: string; duration: number; aspectRatio: string; /** What the table asked for, when no model can make a clip of that length. */ askedSeconds?: number }

export const shotHeader = /^(镜号|镜头号|编号|序号|shot(?: id)?|id)$/i
/** Paths of clips and recordings are results or sound, never something to describe. */
const onlyClips = (c: CsvColumn, row: ShotRow) => c.type === 'attachment' && csvValues(row.cells[c.index]).every((v) => isMediaReference(v) && !isImageReference(v))
/** A shape named in the text, such as 9:16 竖屏. Times like 00:04 are not one. */
const shapeIn = (text: string) => { const m = /(?<!\d)(21|16|9|4|3|1)\s*[:：∶]\s*(9|16|3|4|1)(?!\d)/.exec(text); return m && ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(m[1] + ':' + m[2]) ? m[1] + ':' + m[2] : undefined }
export const storyboardPreset: DraftPreset = storyboard
export const clipSeconds = { min: 4, max: 15 }
export type ShotRow = { index: number; cells: string[] }
export function shotSeconds(columns: CsvColumn[], row: ShotRow, preset: DraftPreset = storyboardPreset) {
  const field = columns.find((c) => namesField(preset.duration, c.name))
  const value = field && row.cells[field.index]?.trim()
  // Storyboards often add the span, as in 5秒（00:00—00:05）.
  return value ? Number(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*(?:$|[（(,，;；])/i.exec(value)?.[1] ?? NaN) : undefined
}
/** true means the storyboard preset that comes with the application. */
type Preset = DraftPreset | boolean
const chosen = (preset: Preset) => preset === true ? storyboardPreset : preset || undefined
function fields(preset: DraftPreset | undefined, kind: 'image' | 'video', columns: CsvColumn[], row: ShotRow) {
  // The order of the names decides, not the order of the columns.
  const get = (names: string[] = []) => names.map((name) => columns.filter((c) => namesField([name], c.name)).map((c) => row.cells[c.index]?.trim()).find(Boolean)).find(Boolean) ?? ''
  const description = get(preset?.[kind]?.prompt)
  const picks = description
    ? undefined
    : columns.filter((c) => row.cells[c.index]?.trim() && !onlyClips(c, row)).map((c) => material(row.index, c, row.cells[c.index]))
  return { description, picks, get }
}
export function shotImages(columns: CsvColumn[], row: ShotRow, kind: 'image' | 'video' = 'image', preset: Preset = false) {
  const use = chosen(preset), { picks } = fields(use, kind, columns, row)
  if (picks) return materialImages(picks)
  return [
    ...new Set(
      columns.flatMap((c) =>
        c.type === 'attachment' && !namesField(use?.ignore, c.name)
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
  preset: Preset = false
): ShotDraft {
  const use = chosen(preset), { get, description, picks } = fields(use, kind, columns, row)
  if (picks) return materialDraft(kind, picks, '创作-' + String(row.index + 1).padStart(3, '0'))
  const shot = get(use!.number) || String(row.index + 1).padStart(3, '0')
  const title = ((use!.title ?? '创作-') + shot).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80)
  const refs = shotImages(columns, row, kind, preset)
  const parts = [description]
  for (const c of columns) {
    if (!namesField(use![kind]!.add, c.name)) continue
    const text = row.cells[c.index]?.trim()
    if (text && text !== description) parts.push(c.name + ' · ' + text)
  }
  const asked = shotSeconds(columns, row, use)
  if (kind === 'video' && Number.isNaN(asked)) throw Error('时长不是秒数，请先修改')
  const duration = Math.min(clipSeconds.max, Math.max(clipSeconds.min, Math.ceil(asked || 8)))
  const text = parts.join('\n'), aspectRatio = get(use!.ratio).replace('：', ':') || shapeIn(text) || shapeIn(row.cells.join('\n')) || '16:9'

  return { kind, text, refs, title, duration, aspectRatio, ...(kind === 'video' && asked && asked !== duration && { askedSeconds: asked }) }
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
  return { kind, text, refs, title, duration: 8, aspectRatio: shapeIn(text) ?? '16:9' }
}
