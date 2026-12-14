import type { ResizeEdge } from './spatialLayout'
import type { HeaderRect } from './folderHeader'

export function resizeCursor(edge: ResizeEdge) {
  switch (edge) {
    case 'e': case 'w': return 'width'
    case 'n': case 's': return 'height'
    case 'ne': case 'sw': return 'reverse'
    default: return 'both'
  }
}

// The frame is in screen pixels. Avoid a cluster of overlapping knobs when zoomed out.
export function frameHandles({ x, y, w, h }: HeaderRect) {
  const handles: { edge: ResizeEdge; x: number; y: number }[] = []
  if (w < 10 || h < 10) return handles
  handles.push({ edge: 'se', x: x + w, y: y + h })
  if (w < 32 || h < 32) return handles
  handles.push({ edge: 'nw', x, y }, { edge: 'ne', x: x + w, y }, { edge: 'sw', x, y: y + h })
  if (w >= 80) handles.push({ edge: 'n', x: x + w / 2, y }, { edge: 's', x: x + w / 2, y: y + h })
  if (h >= 80) handles.push({ edge: 'w', x, y: y + h / 2 }, { edge: 'e', x: x + w, y: y + h / 2 })
  return handles
}
