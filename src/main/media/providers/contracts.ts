import { z } from 'zod'
import type { AudioInput, ImageInput, VideoInput, MediaReference } from '../contracts'

export const channelSchema = z.enum(['ppio', 'novita'])
export type Channel = z.infer<typeof channelSchema>
export const legacyVideoChannel: Channel = 'novita'
export interface VideoPoll {
  state: 'running' | 'succeeded' | 'failed'
  url?: string
  lastFrameUrl?: string
  /** Safe to show: a moderation category or a short summary, never the upstream text. */
  reason?: string
  /** The provider's own code and message, for an agent to tell why. */
  detail?: string
}

export interface GenerationProvider {
  /** Set when a separate generation service holds the keys. */
  readonly url?: string
  readonly connected?: boolean
  onChange?: () => void
  ready?(): Promise<void>
  /** Read what the service offers again, e.g. after the paying account signed in or out. */
  refresh?(): Promise<void>
  readonly videoChannel?: Channel
  capabilities(): import('@core/referenceVideo').MediaCapabilities
  checkVideoReferences?(refs: MediaReference[]): Promise<void>
  image(input: ImageInput, refs: MediaReference[]): Promise<{ data: Uint8Array; mime: string }>
  video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void): Promise<string>
  /** Only the generation service offers audio. Direct mode has no key for it. */
  audio?(input: AudioInput, refs: MediaReference[], progress: (phase: string) => void): Promise<{ data: Uint8Array; subtitles?: Uint8Array }>
  /** A recording as text. Only the generation service offers it. seconds is its length, which is what is held. */
  transcribe?(recording: string, input: { seconds: number; speakers: boolean }, progress: (phase: string) => void): Promise<import('@core/transcript').Transcript>
  poll(id: string, channel?: Channel, signal?: AbortSignal): Promise<VideoPoll>
  download(url: string, signal?: AbortSignal): Promise<Uint8Array>
  downloadImage?(url: string, signal?: AbortSignal): Promise<{ data: Uint8Array; mime: string }>
}
