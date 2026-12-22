export type MediaChannel = 'ppio' | 'novita'
export type MediaKeyPatch = {
  imageProvider: MediaChannel
  videoProvider: MediaChannel
  ppio?: string
  novita?: string
  storage?: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }
}
export interface MediaSettings {
  imageProvider: MediaChannel
  videoProvider: MediaChannel
  ppio: boolean
  novita: boolean
  storage: boolean
  saved: boolean
  /** Keys live in a separate generation service. Nothing to configure on this computer. */
  service?: { url: string; connected: boolean }
  locked: boolean
  error?: 'invalid' | 'busy' | 'storage'
}
