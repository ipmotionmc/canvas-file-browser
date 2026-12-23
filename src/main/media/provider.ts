import type { MediaCredentials } from './credentials'
import { legacyVideoChannel, type Channel, type GenerationProvider } from './providers/contracts'
import type { ImageInput, VideoInput, MediaReference } from './contracts'
import { R2ReferenceStore, type ReferenceStore } from './storage'
import { Gateway, downloadImage, downloadVideo } from './providers/transport'
import { offered, routes } from './providers/routes'
import { generateImage } from './providers/gemini'
import { Seedance } from './providers/seedance'
import { checkReferenceImages } from './providers/referenceImage'
import { RemoteMediaProvider, type MediaServiceConfig } from './providers/remote'

export type { VideoPoll, GenerationProvider } from './providers/contracts'
// Release builds can name a service so a new installation needs no setup. Development builds leave it empty.
declare const __MEDIA_SERVICE__: MediaServiceConfig | null | undefined
const bundled = typeof __MEDIA_SERVICE__ === 'undefined' ? null : __MEDIA_SERVICE__

/** Where a signed-in 唐伯虎 account generates, paying with its media credits. */
export const ACCOUNT_MEDIA_SERVICE = 'https://www.shinghan.com/gen'

/** The desktop app's signed-in account, when there is one: its device token pays for generation. */
let account: (() => string | null) | undefined
export function useAccountForMedia(token: () => string | null) { account = token }

/**
 * A configured service comes first, then keys kept on this computer. Without
 * either, the 唐伯虎 account pays with its media credits while signed in, and
 * the service this build names is used otherwise.
 */
export function createProvider(credentials: MediaCredentials): GenerationProvider {
  if (credentials.service) return new RemoteMediaProvider(credentials.service)
  if (credentials.ppio || credentials.novita) return new CloudMediaProvider(credentials)
  if (account) {
    const signedIn = account
    const url = process.env.CANVAS_MEDIA_ACCOUNT_URL || ACCOUNT_MEDIA_SERVICE
    return new RemoteMediaProvider({ url, token: () => signedIn() ?? (bundled?.url === url && typeof bundled.token === 'string' ? bundled.token : '') }, fetch, true)
  }
  return bundled ? new RemoteMediaProvider(bundled) : new CloudMediaProvider(credentials)
}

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
      ...(this.videoChannel === 'ppio' && { referenceVideo: { minPixels: 407696, maxPixels: 8295044 } }),
      models: [...offered(this.imageChannel, 'image'), ...offered(this.videoChannel, 'video')],
    }
  }
  private gateway(channel: Channel) {
    return new Gateway(routes[channel].origin, this.credentials[channel], this.request)
  }
  private seedance(channel: Channel) {
    return new Seedance(this.gateway(channel), channel, this.store)
  }
  image(input: ImageInput, refs: MediaReference[]) {
    return generateImage(this.gateway(this.imageChannel), this.imageChannel, input, refs, url => this.downloadImage(url))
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
  downloadImage(url: string, signal?: AbortSignal) {
    return downloadImage(url, this.request, signal)
  }
}
