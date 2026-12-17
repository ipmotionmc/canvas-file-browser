export const windowEdges = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as const
export type WindowEdge = (typeof windowEdges)[number]
type Point = { x: number; y: number }
type Bounds = Point & { width: number; height: number }

// Measure every movement from the initial screen coordinates. The local
// origin moves with the top and left edges, including on secondary displays.
export function draggedBounds(
  edge: WindowEdge,
  initial: Bounds,
  start: Point,
  pointer: Point,
  minimum: [number, number],
  topLimit: number
): Bounds {
  const dx = Math.round(pointer.x - start.x)
  const dy = Math.round(pointer.y - start.y)
  const right = initial.x + initial.width
  const bottom = initial.y + initial.height
  const x = edge.includes('w') ? Math.min(initial.x + dx, right - minimum[0]) : initial.x
  const y = edge.includes('n') ? Math.min(Math.max(initial.y + dy, topLimit), bottom - minimum[1]) : initial.y
  return {
    x,
    y,
    width: edge.includes('e') ? Math.max(minimum[0], initial.width + dx) : right - x,
    height: edge.includes('s') ? Math.max(minimum[1], initial.height + dy) : bottom - y,
  }
}
