import type { Rect, ReplayCamera, ReplayState } from '@core/operations'
import type { ShotWindow } from './shotMotion'

type Size = Pick<Rect, 'width' | 'height'>
export type FramingCue = {
  shot: ShotWindow
  nodeId: string
  time: number
  finale: boolean
  seekId: number
  speed: number
}

/** Use only the editor's existing hold immediately before a close-up. In
 * particular, do not pull in the camera before a file has actually arrived. */
export function framingCue(
  previews: ShotWindow[],
  finale: ShotWindow | undefined,
  state: ReplayState,
  time: number,
  seekId: number,
  speed: number
): FramingCue | undefined {
  const shot = previews.find((s) => time < s.end)
  if (!shot || shot.guidance || shot.end - shot.start < 1500) return
  const lead = Math.min(shot.lead - 90, shot === finale ? 1450 : 650)
  // Cut back to the recorded wide view under the opaque, settled artwork.
  if (
    lead < 410 ||
    time < shot.start - lead ||
    time >= shot.start + Math.min(1200, (shot.end - shot.start) * 0.4)
  )
    return
  const version = state.versions[shot.versionId]
  const node = version && state.nodes[version.nodeId]
  if (!node || node.deleted || version.unavailable || node.versionIds.at(-1) !== version.id) return
  return { shot, nodeId: node.id, time, seekId, speed, finale: shot === finale }
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const unit = (n: number) => Math.max(0, Math.min(1, n))

export function canApproach(cue: FramingCue) {
  return cue.speed <= 1.5 && cue.shot.start - cue.time >= 380 * cue.speed
}

/** Plan once from the engine's resident image bounds, including layout scales
 * and letterboxing in nested folders. Never infer positions from a later OP. */
export function composeFrame(cue: FramingCue, camera: ReplayCamera, frame: Size, viewport: Size, file: Rect) {
  const { width, height } = viewport
  const z = Math.min(width / frame.width, height / frame.height) * camera.zoom
  const x = file.x + file.width / 2 - width / 2
  const y = file.y + file.height / 2 - height / 2
  const fraction = Math.max(file.width / width, file.height / height)
  if (
    !Number.isFinite(x + y + fraction + z) ||
    z <= 0 ||
    Math.min(file.width, file.height) < 8 ||
    Math.abs(x) > width / 2 ||
    Math.abs(y) > height / 2 ||
    fraction >= 0.46
  )
    return
  const duration = cue.shot.start - cue.time
  if (!canApproach(cue)) return
  const zoom = Math.min(cue.finale ? 2.35 : 1.66, Math.max(1, (cue.finale ? 0.4 : 0.315) / fraction))
  const center = cue.finale ? 0.89 : 0.64
  // Leave the surrounding folder recognisable, even for a very small source.
  const dx = -x * center
  const dy = -(y + height * 0.034) * center
  if (zoom < 1.06 && Math.hypot(dx, dy) < Math.min(width, height) * 0.09) return
  return {
    shot: cue.shot,
    seekId: cue.seekId,
    at(time: number) {
      const t = unit((time - cue.time) / duration)
      const ease = smooth(smooth(t) * 0.45 + t * 0.55)
      const scale = zoom ** ease
      const cx = x + dx * ease,
        cy = y + dy * ease
      return {
        // Interpolate the centre on screen, then solve for the world camera.
        // Zoom and pan follow a straight path even on very wide displays.
        camera: {
          x: camera.x + (x - cx / scale) / z,
          y: camera.y + (y - cy / scale) / z,
          zoom: camera.zoom * scale,
        },
        strength: smooth(unit(t * 1.4)) * (1 - smooth(unit((time - cue.shot.start) / 160))),
      }
    },
  }
}
