import type { ShotWindow } from './shotMotion'

const ease = (t: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2

/** The playhead owns every phase, including entry and return. A direct seek
 * into the introduction should already identify the source, even on pause. */
export function guideMotion(shot: ShotWindow, time: number, checkpoint: number, reduced: boolean) {
  const elapsed = time - shot.start
  const length = shot.end - shot.start
  const unit = Math.min(1, length / 5500)
  const intro = 1550 * unit
  const expand = 540 * unit
  const exit = 460 * unit
  const jumped = checkpoint >= shot.start
  const enter = jumped || reduced ? 1 : ease(elapsed / (255 * unit))
  const leave = ease((shot.end - time) / exit)
  const trace = jumped || reduced ? 1 : ease((elapsed / unit - 155) / 520)
  const open = ease((elapsed - intro) / expand)
  const mediaStart = intro + expand * 0.5
  return {
    opacity: enter * leave,
    trace,
    anchor: (1 - open) * (reduced ? 1 : ease(trace * 4 - 2.8)),
    // Never retrace the connector on the way out.
    art: open * leave,
    expandAt: intro,
    mediaStart,
    mediaTime: Math.max(0, elapsed - mediaStart),
    annotation: (index: number) => (reduced ? 1 : ease((elapsed / unit - 2270 - index * 660) / 410)),
  }
}
