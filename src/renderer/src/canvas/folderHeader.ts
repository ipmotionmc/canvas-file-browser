/** Folder chrome is measured in screen pixels, independently of content scale. */
export const FOLDER_HEADER_HEIGHT = 34
export interface HeaderRect { x: number; y: number; w: number; h: number }
export type FolderAction = 'arrange' | 'menu'
export function folderHeader(rect: HeaderRect, viewportWidth: number) {
  if (rect.w < 160 || rect.h < FOLDER_HEADER_HEIGHT * 2) return null
  const x = Math.max(rect.x, 0), right = Math.min(rect.x + rect.w, viewportWidth)
  const w = Math.max(0, right - x)
  const actions: (HeaderRect & { action: FolderAction })[] = []
  if (w >= 140) actions.push({ action: 'menu', x: right - 36, y: rect.y + 5, w: 26, h: 24 })
  if (w >= 260) actions.push({ action: 'arrange', x: right - 118, y: rect.y + 5, w: 76, h: 24 })
  return { x, y: rect.y, w, h: FOLDER_HEADER_HEIGHT, actions }
}
