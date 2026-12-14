import { join } from 'node:path'
import { MediaService } from './service'
import { loadMediaConfig } from './credentials'
import { CloudMediaProvider } from './provider'

export async function createMediaService(userData: string) {
  const { credentials, protectedPaths } = await loadMediaConfig(userData)
  const service = new MediaService(join(userData, 'media-jobs'), new CloudMediaProvider(credentials), {
    protectedPaths,
  })
  await service.initialize()
  service.resumePendingVideos()
  return service
}
