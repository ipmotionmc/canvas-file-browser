import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReplayTimeline, resourceBytes, type ReplayBundle } from '../src/core/operations.ts'
import { mediaPath } from '../src/core/replay/limits.ts'

// Only run for an explicitly prepared, verified export. Never transcode an
// imported replay in the player. Poster availability is optional.
const formats = new Map([
  ['image/jpeg', 'jpeg_pipe'],
  ['image/png', 'png_pipe'],
  ['image/webp', 'webp_pipe'],
  ['video/mp4', 'mov'],
  ['video/webm', 'matroska'],
])
export async function chapterPosters(bundle: ReplayBundle, root: string, { offline = false } = {}) {
  const posters = new Map<string, Buffer>()
  const shots = bundle.presentation.segments.filter((s) => s.previewVersionId && !s.previewDocument)
  if (!shots.length) return posters
  const state = new ReplayTimeline(bundle).atSequence(bundle.operations.length)
  const scratch = await mkdtemp(join(tmpdir(), 'canvas-chapters-'))
  try {
    for (const shot of shots.slice(0, 64)) {
      const version = state.versions[shot.previewVersionId!]
      if (!version || version.unavailable) continue
      const resource = bundle.resources[version.resourceId]
      const format = formats.get(resource?.mime)
      if (!format) continue
      // The gallery has a separate cover. Offline, the finale's still doubles
      // as the video poster, so keep the entire frame at presentation size.
      const cover =
        offline &&
        shot === bundle.presentation.segments.at(-1) &&
        version.nodeId === bundle.presentation.featuredNodeIds?.[0] &&
        resource.mime === 'video/mp4'
      const external = resource.encoding === 'external'
      const source = external ? join(root, mediaPath(resource)) : join(scratch, 'asset')
      if (!external) await writeFile(source, resourceBytes(resource), { mode: 0o600 })
      const time = ((shot.previewOffset ?? 0) + Math.min(950, shot.duration / 3)) / 1000
      const frame = spawnSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-protocol_whitelist',
          'file',
          '-threads',
          '1',
          ...(resource.mime.startsWith('video/') ? ['-ss', String(time)] : []),
          '-f',
          format,
          '-i',
          source,
          '-frames:v',
          '1',
          '-an',
          '-sn',
          '-vf',
          cover
            ? 'scale=1280:1280:force_original_aspect_ratio=decrease'
            : 'scale=320:180:force_original_aspect_ratio=increase,crop=320:180',
          '-c:v',
          'mjpeg',
          '-q:v',
          cover ? '4' : '5',
          '-f',
          'image2pipe',
          'pipe:1',
        ],
        { timeout: 8000, maxBuffer: cover ? 1024 * 1024 : 256 * 1024 }
      )
      if (frame.error && 'code' in frame.error && frame.error.code === 'ENOENT') break
      if (frame.status === 0 && frame.stdout?.length) posters.set(shot.id, frame.stdout)
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return posters
}
