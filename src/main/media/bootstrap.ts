import { join } from 'node:path'
import { MediaService } from './service'
import { loadMediaConfig } from './credentials'
import { createProvider } from './provider'

export async function createMediaService(userData: string, observe?: MediaService['onObservation'], config?: Awaited<ReturnType<typeof loadMediaConfig>>, recover = true) {
  const { credentials, protectedPaths } = config ?? await loadMediaConfig(userData)
  const service = new MediaService(join(userData, 'media-jobs'), createProvider(credentials), {
    protectedPaths,
  })
  // Install the observer before automatic recovery, even when no project tab is open.
  service.onObservation = observe
  await service.initialize()
  if (recover) service.resumePendingVideos()
  return service
}
