/** System v0.1 · zoom tiers. A folder opens when it is wide enough on screen, with hysteresis,
 * and siblings switch together so one view never mixes cover cards and open folders. */
export const COLLAPSE_RATIO = 0.75   // collapse threshold = open threshold × 0.75
export const GROUP_FLOOR = 0.5       // once siblings open, members down to half the threshold open too
export const SOLO_CEILING = 2.5      // a sibling this large opens even when the group stays closed

/** Whether a parent's folder children open, decided by their median on-screen width. */
export function siblingsOpen(previous: boolean | undefined, widths: number[], expand: number): boolean {
  if (!widths.length) return false
  const sorted = [...widths].sort((a, b) => a - b), median = sorted[sorted.length >> 1]
  return previous ? median >= expand * COLLAPSE_RATIO : median >= expand
}

/** One folder's open state. `group` is the parent's sibling decision; undefined for the root. */
export function folderOpen(previous: boolean, width: number, expand: number, group?: boolean): boolean {
  const at = (threshold: number) => previous ? width >= threshold * COLLAPSE_RATIO : width >= threshold
  if (group === undefined) return at(expand)
  return group ? at(expand * GROUP_FLOOR) : at(expand * SOLO_CEILING)
}
