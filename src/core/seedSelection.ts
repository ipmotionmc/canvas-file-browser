import type { Entry } from './types'
import type { Seed, SeedRef } from './seed'
import { defaultModel, maxReferences, mediaModel } from './mediaModels'

export type SeedInput = { entry: Entry; ref: SeedRef }
export type OutputKind = 'image' | 'video'

export function canReference(kind: Seed['kind'], file: Entry) {
  if (file.kind !== 'file') return false
  if (file.fileType === 'image') return /\.(png|jpe?g|webp)$/i.test(file.name)
  if (kind === 'image') return false
  if (file.fileType === 'video') return /\.(mp4|mov)$/i.test(file.name)
  return file.fileType === 'audio' && /\.(wav|mp3)$/i.test(file.name)
}

export const pathFrom = (root: string, path: string) =>
  path.slice(root.length).replaceAll('\\', '/').replace(/^\/+/, '')

// Never silently omit a selected input. The seed schema remains the final authority.
export function canCompose(kind: OutputKind, files: Entry[]) {
  if (!files.length || files.length > maxReferences(mediaModel(defaultModel[kind])!)) return false
  if (!files.every((file) => canReference(kind, file))) return false
  if (kind === 'image') return true
  const count = (type: SeedRef['kind']) => files.filter((file) => file.fileType === type).length
  return count('image') <= 9 && count('video') <= 3 && count('audio') <= 3 && count('audio') < files.length
}

export function seedInputs(root: string, files: Entry[]): SeedInput[] {
  return files.map((entry) => ({
    entry,
    ref: { path: pathFrom(root, entry.path), kind: entry.fileType as SeedRef['kind'] },
  }))
}

export function inputMentions(inputs: SeedInput[]) {
  return inputs.map(({ ref }) => (ref.path.includes('」') ? '' : '@「' + ref.path + '」 ')).join('')
}
