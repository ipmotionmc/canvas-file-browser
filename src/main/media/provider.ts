import type { MediaCredentials } from './credentials'
import { legacyVideoChannel, type Channel, type GenerationProvider } from './providers/contracts'
import type { ImageInput, VideoInput, MediaReference } from './contracts'
import { R2ReferenceStore, type ReferenceStore } from './storage'
import { Gateway, downloadVideo } from './providers/transport'
import { routes } from './providers/routes'
import { generateImage } from './providers/gemini'
import { Seedance } from './providers/seedance'
import { checkReferenceImages } from './providers/referenceImage'

export type { VideoPoll, GenerationProvider } from './providers/contracts'
export class CloudMediaProvider implements GenerationProvider {
  readonly checkVideoReferences = checkReferenceImages
  private readonly store?: ReferenceStore
  private readonly imageChannel: Channel
  readonly videoChannel: Channel
  constructor(
    private credentials: MediaCredentials,
    private request: typeof fetch = fetch,
    store?: ReferenceStore
  ) {
    this.store = store ?? (credentials.storage ? new R2ReferenceStore(credentials.storage) : undefined)
    this.imageChannel = credentials.imageProvider ?? 'ppio'
    this.videoChannel = credentials.videoProvider ?? legacyVideoChannel
  }
  capabilities() {
    const video = !!this.credentials[this.videoChannel]
    return {
      image: !!this.credentials[this.imageChannel], video, references: video && !!this.store,
      // PPIO checks total video pixels at asset registration.
      ...(this.videoChannel === 'ppio' && { referenceVideo: { minPixels: 407696, maxPixels: 8847360 } }),
    }
  }
  private gateway(channel: Channel) {
    return new Gateway(routes[channel].origin, this.credentials[channel], this.request)
  }
  private seedance(channel: Channel) {
    return new Seedance(this.gateway(channel), routes[channel], this.store)
  }
  image(input: ImageInput, refs: MediaReference[]) {
    return generateImage(this.gateway(this.imageChannel), input, refs)
  }
  video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void) {
    return this.seedance(this.videoChannel).video(input, refs, progress)
  }
  poll(id: string, channel = this.videoChannel, signal?: AbortSignal) {
    return this.seedance(channel).poll(id, signal)
  }
  download(url: string, signal?: AbortSignal) {
    return downloadVideo(url, this.request, signal)
  }
}
