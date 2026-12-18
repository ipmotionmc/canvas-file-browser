import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ReplayBundle } from '@core/operations'
import { MAX_REPLAY_FILE_BYTES } from '@core/replay/limits'
import { copyMedia } from './mediaStore'
import { atomicFile } from '../projectStorage'

/** The picker supplies a new directory, so an interrupted export cannot clobber user files. */
export async function exportFolder(bundle: ReplayBundle, source: string, destination: string) {
  const manifest = JSON.stringify(bundle)
  if (Buffer.byteLength(manifest) > MAX_REPLAY_FILE_BYTES) throw Error('回放清单超过 96 MiB')
  await fs.mkdir(destination, { mode: 0o700 })
  try {
    for (const r of Object.values(bundle.resources)) {
      if (r.encoding === 'external') await copyMedia(source, destination, r)
    }
    const file = join(destination, 'project.canvas-replay.json')
    await atomicFile(file, manifest, true)
    return file
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
