/** Shared bounds for native capture, replay validation and website imports. */
export const MAX_REPLAY_RESOURCE_BYTES = 12 * 1024 * 1024
export const MAX_REPLAY_TOTAL_BYTES = 64 * 1024 * 1024
export const MAX_REPLAY_FILE_BYTES = 96 * 1024 * 1024

// Sidecars are streamed, never decoded into the JSON or sent as IPC payloads.
export const MAX_MEDIA_FILE_BYTES = 2 * 1024 ** 3
export const MAX_MEDIA_TAKE_BYTES = 4 * 1024 ** 3
export const MAX_HISTORY_BYTES = 8 * 1024 ** 3
export const MEDIA_THRESHOLD = 2 * 1024 ** 2
const extensions = new Map(
  Object.entries({
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
  })
)
export const canDetach = (mime: string) => extensions.has(mime)
/** Paths are derived entirely from validated fields. A manifest never specifies a URL. */
export function mediaPath(r: { sha256: string; mime: string }) {
  const ext = extensions.get(r.mime)
  if (!ext || !/^[a-f0-9]{64}$/.test(r.sha256)) throw Error('无效的回放素材')
  return 'replay-media/' + r.sha256 + '.' + ext
}
