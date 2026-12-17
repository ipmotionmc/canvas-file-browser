import type { Rect, ReplayBundle, ReplayState } from '@core/operations'
import type { previewWindows } from './playback'

export type ShotWindow = ReturnType<typeof previewWindows>[number]

/** The edit owns the shots. Keep recorded file opens and ordinary previews independent. */
export function finalScreening(
  bundle: ReplayBundle,
  state: ReplayState,
  shots: ShotWindow[],
  duration: number
) {
  const shot = shots.at(-1)
  if (!shot || shot.guidance || shot.end !== duration || shot.offset !== 0 || shot.end - shot.start < 12000)
    return
  const version = state.versions[shot.versionId]
  if (
    !version ||
    version.nodeId !== bundle.presentation.featuredNodeIds?.[0] ||
    bundle.resources[version.resourceId]?.mime !== 'video/mp4'
  )
    return
  return shot
}

// Give only the next shot a chance to decode. The caller also checks the current
// version and its live node before looking up any URL.
export function warmShot(shots: ShotWindow[], time: number) {
  const next = shots.find((shot) => shot.start > time)
  if (next && !next.document && next.start - time <= 700) return next
}

export function shotOrigin(node: Rect | null, stage: Rect) {
  if (!node || node.width < 6 || node.height < 6 || !stage.width || !stage.height) return null
  const x = node.x + node.width / 2 - stage.x - stage.width / 2
  const y = node.y + node.height / 2 - stage.y - stage.height / 2
  const scale = Math.min(node.width / stage.width, node.height / stage.height)
  if (!Number.isFinite(x + y + scale) || scale >= 1 || scale <= 0) return null
  return { x, y, scale }
}

const clamp = (n: number) => Math.max(0, Math.min(1, n))
const smooth = (n: number) => n * n * (3 - 2 * n)

/** Use the shared presentation clock, never a second animation loop. Scrubbing
 * lands directly on a legible frame. The last cut holds through its last sample. */
export function shotMotion(
  shot: ShotWindow,
  time: number,
  checkpoint: number,
  speed: number,
  finale: boolean,
  origin: ReturnType<typeof shotOrigin>
) {
  const length = shot.end - shot.start
  const entering = checkpoint < shot.start
  const leaving = !finale && checkpoint < shot.end - Math.min(540, length / 3)
  const enter = entering ? clamp((time - shot.start) / Math.min(length * 0.23, speed * 520)) : 1
  const leave = leaving ? clamp((shot.end - time) / Math.min(length * 0.18, speed * 390)) : 1
  const t = Math.min(enter, leave)
  const flight = origin && speed <= 2 && length / speed >= 1200
  const distance = 1 - smooth(1 - (1 - t) ** 2)
  const scale = 1 - (flight ? 1 - origin.scale : 0.025) * distance
  const x = flight ? origin.x * distance : 0
  const y = flight ? origin.y * distance : 0
  return {
    transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
    mat: smooth(clamp(t * 1.35)),
    art: smooth(clamp(t * (flight ? 4.5 : 1.65))),
    controls: smooth(clamp((t - 0.38) / 0.62)),
  }
}
