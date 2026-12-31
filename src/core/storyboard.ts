import { mediaModel } from './mediaModels'
import type { CsvColumn } from './csvTable'
import { nextSeedName, seedFormat, seedSchema, type Seed } from './seed'
import { materialDraft, shotDraft, type Material, type ShotDraft, type ShotRow } from './shotDraft'
export * from './shotDraft'

type Names = { name: string }[]
export const shotSeed = (kind: 'image' | 'video', columns: CsvColumn[], row: ShotRow, paths: Map<string, string>, names: Names, preset = false) =>
  draftSeed(shotDraft(kind, columns, row, preset), paths, names)
export const materialSeed = (kind: 'image' | 'video', picks: Material[], paths: Map<string, string>, names: Names, title?: string) =>
  draftSeed(materialDraft(kind, picks, title), paths, names)

/** @param paths where each reference in the table is, relative to the project */
export function draftSeed({ kind, text, refs, title, duration, aspectRatio }: ShotDraft, paths: Map<string, string>, names: Names): Seed {
  const pathsForShot = new Map<string, string>()
  for (const ref of refs) {
    const path = paths.get(ref)
    if (!path) throw Error('找不到参考图 ' + ref)
    if (!/\.(png|jpe?g|webp)$/i.test(path) || path.includes('」')) throw Error('请检查参考图格式及文件名 ' + ref)
    pathsForShot.set(ref, path)
  }
  const unique = [...new Set(pathsForShot.values())]
  const references = unique.map((path) => ({ path, kind: 'image' as const }))
  // Tables keep Seedance 2.0 for video: their lengths and references were planned for it.
  const model = kind === 'image' ? 'nano-banana-2' : 'seedance-2.0'
  if (references.length > mediaModel(model)!.references.image) throw Error('参考图过多，请减少图片数量')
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
    model,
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
