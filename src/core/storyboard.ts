import { defaultModel, mediaModel } from './mediaModels'
import { csvValues, type CsvColumn } from './csvTable'
import { nextSeedName, seedFormat, seedSchema, type Seed } from './seed'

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
          ? csvValues(row.cells[c.index] ?? '')
          : []
      )
    ),
  ]
}

export function shotSeed(
  kind: 'image' | 'video',
  columns: CsvColumn[],
  row: ShotRow,
  paths: Map<string, string>,
  names: { name: string }[],
  preset = false
): Seed {
  const { get, description, picks } = fields(preset, kind, columns, row)
  if (picks) return materialSeed(kind, picks, paths, names, '创作-' + String(row.index + 1).padStart(3, '0'))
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

  return buildSeed(kind, parts.join('\n'), refs, paths, names, title, duration, aspectRatio)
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
export function materialSeed(
  kind: 'image' | 'video',
  picks: Material[],
  paths: Map<string, string>,
  names: { name: string }[],
  title = '自由创作'
) {
  const refs = materialImages(picks)
  const text = picks
    .filter((p) => !p.image)
    .map((p) => p.value.trim())
    .filter(Boolean)
    .join('\n')
  if (!text && !refs.length) throw Error('请先选取文字或图片')
  return buildSeed(kind, text, refs, paths, names, title, 8, '16:9')
}

function buildSeed(
  kind: 'image' | 'video',
  text: string,
  refs: string[],
  paths: Map<string, string>,
  names: { name: string }[],
  title: string,
  duration: number,
  aspectRatio: string
) {
  const pathsForShot = new Map<string, string>()
  for (const ref of refs) {
    const path = paths.get(ref)
    if (!path) throw Error('找不到参考图 ' + ref)
    if (!/\.(png|jpe?g|webp)$/i.test(path) || path.includes('」')) throw Error('请检查参考图格式及文件名 ' + ref)
    pathsForShot.set(ref, path)
  }
  const unique = [...new Set(pathsForShot.values())]
  const references = unique.map((path) => ({ path, kind: 'image' as const }))
  if (references.length > mediaModel(defaultModel[kind])!.references.image) throw Error('参考图过多，请减少图片数量')
  let prompt = text.replace(/@「([^」]+)」/g, (_, ref: string) => {
    const path = pathsForShot.get(ref) ?? unique.find((p) => p === ref)
    if (!path) throw Error('请一并选取参考图 ' + ref + ' 或移除引用')
    return '@「' + path + '」'
  })
  const rest = unique.filter((path) => !prompt.includes('@「' + path + '」'))
  if (rest.length) prompt += (prompt ? '\n' : '') + '参考 ' + rest.map((path) => '@「' + path + '」').join(' ')
  const base = names.some(
    (e) => e.name.replace(/\.(seed\.json|png|jpe?g|webp|mp4)$/i, '').toLowerCase() === title.toLowerCase()
  )
    ? nextSeedName(title + '.png', names)
    : title
  const seed = seedSchema.safeParse({
    format: seedFormat,
    version: 1,
    seedId: crypto.randomUUID(),
    kind,
    prompt,
    references,
    outputName: base + (kind === 'image' ? '.png' : '.mp4'),
    model: kind === 'image' ? 'nano-banana-2' : 'seedance-2.0',
    parameters:
      kind === 'image'
        ? { imageSize: '2K', aspectRatio }
        : {
            mode: references.length ? 'reference' : 'text',
            durationSeconds: duration,
            generateAudio: true,
            resolution: '720p',
            aspectRatio,
          },
  })
  if (!seed.success) throw Error('请检查画幅、提示词长度及参考图路径')
  return seed.data
}
