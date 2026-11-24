export type DockSpot = 'bottom' | 'top' | 'left' | 'right'
export const DOCK_SPOTS: DockSpot[] = ['bottom', 'top', 'left', 'right']

/** The snap spot closest to a point, measured against the canvas surface edges. Ties prefer the bottom. */
export function nearestSpot(x: number, y: number, rect: { left: number; top: number; right: number; bottom: number }): DockSpot {
  const d: Record<DockSpot, number> = { top: y - rect.top, bottom: rect.bottom - y, left: x - rect.left, right: rect.right - x }
  return DOCK_SPOTS.reduce((best, s) => d[s] < d[best] ? s : best, 'bottom' as DockSpot)
}

export function parseSpot(value: string | null): DockSpot {
  return DOCK_SPOTS.includes(value as DockSpot) ? value as DockSpot : 'bottom'
}
