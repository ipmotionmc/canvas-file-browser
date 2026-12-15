import { z } from 'zod'
import type { ImageInput, VideoInput, MediaReference } from '../contracts'

export const channelSchema = z.enum(['ppio', 'novita'])
export type Channel = z.infer<typeof channelSchema>
export const legacyVideoChannel: Channel = 'novita'
export interface VideoPoll {
  state: 'running' | 'succeeded' | 'failed'
  url?: string
}

export interface GenerationProvider {
  readonly videoChannel?: Channel
  capabilities(): { image: boolean; video: boolean; references: boolean }
  checkVideoReferences?(refs: MediaReference[]): Promise<void>
  image(input: ImageInput, refs: MediaReference[]): Promise<{ data: Uint8Array; mime: string }>
  video(input: VideoInput, refs: MediaReference[], progress: (phase: string) => void): Promise<string>
  poll(id: string, channel?: Channel, signal?: AbortSignal): Promise<VideoPoll>
  download(url: string, signal?: AbortSignal): Promise<Uint8Array>
}
