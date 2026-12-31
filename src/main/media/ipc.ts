import { dirname, join, relative } from 'node:path'
import type { Seed } from '@core/seed'
import type { Broadcast, Registry } from '../host'
import { within } from './files'
import { saveSeed } from './seeds'
import type { MediaService } from './service'

export function registerSeedIpc(
  { handle }: Registry,
  broadcast: Broadcast,
  media: MediaService,
  currentRoot: () => string | null,
  sameWorkspace: (id: string, cwd: string) => boolean
) {
  const root = () => {
    const path = currentRoot()
    if (!path) throw new Error('请打开工作区')
    return path
  }
  media.onChange = (cwd, path) => {
    const base = currentRoot(),
      dir = dirname(join(cwd, path))
    if (!base || !within(base, dir)) return
    broadcast('fs:changed', { root: base, paths: [dir] })
  }
  handle('seeds:jobs', () => media.projectJobs(root()))
  handle('seeds:capabilities', () => media.capabilities())
  handle('seeds:save', (_, dir: string, seed: Seed) => saveSeed(root(), dir, seed))
  handle('seeds:update', (_, path: string, expected: Seed, next: Seed) =>
    media.updateSeed(root(), path, expected, next)
  )
  handle('seeds:renew', (_, path: string, expected: Seed, next: Seed) =>
    media.renewSeed(root(), path, expected, next)
  )
  handle('seeds:attach', (_, path: string, seed: Seed) => media.archive.attach(root(), path, seed))
  handle('seeds:history', (_, path: string) => media.archive.history(root(), path))
  handle('seeds:snapshot', (_, id: string, i: number) => media.archive.snapshot(root(), id, i))
  handle('seeds:transcribe', async (_, path: string, speakers?: boolean) => {
    const base = root(), files = await media.transcribe(base, relative(base, path), speakers === true)
    return { ...files, transcript: join(base, files.transcript), subtitles: join(base, files.subtitles) }
  })
  handle('seeds:resume', async (_, id: string) => {
    await media.resume(root(), id)
  })
  handle('seeds:submit', async (_, path: string, expected: Seed, sessionId?: string) => {
    const cwd = root()
    const linked = typeof sessionId === 'string' && sameWorkspace(sessionId, cwd) ? sessionId : undefined
    await media.submitSeed(cwd, path, expected, linked)
    return true
  })
}
