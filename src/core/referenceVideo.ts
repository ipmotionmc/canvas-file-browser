export interface VideoPixelRange {
  minPixels: number
  maxPixels: number
}

export interface MediaCapabilities {
  image: boolean
  video: boolean
  references: boolean
  referenceVideo?: VideoPixelRange
}

export function videoSizeIssue(
  path: string,
  width: number,
  height: number,
  bounds: VideoPixelRange,
  tr: (source: string) => string = (source) => source
) {
  const pixels = width * height
  if (pixels >= bounds.minPixels && pixels <= bounds.maxPixels) return
  const reason = pixels < bounds.minPixels ? tr('分辨率过低。') : tr('分辨率过高。')
  return `${path} · ${width}×${height} · ${reason} ${tr('请用原素材重新导出，例如 1280×720 或 720×1280。')}`
}
