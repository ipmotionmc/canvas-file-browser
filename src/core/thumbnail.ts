// Cache keys and HTTP requests use fixed long-edge sizes. Fractional zoom
// changes should not produce a new derivative for every frame.
export const thumbnailEdges = [128, 320, 768, 2048] as const
export type ThumbnailEdge = typeof thumbnailEdges[number]

export function thumbnailEdge(pixels: number): ThumbnailEdge {
  return thumbnailEdges.find(edge => pixels <= edge) ?? 2048
}
