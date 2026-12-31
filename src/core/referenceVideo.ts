export interface VideoPixelRange {
  minPixels: number
  maxPixels: number
}

export interface MediaCapabilities {
  image: boolean
  video: boolean
  audio?: boolean
  /** Recordings can be turned into text. */
  transcript?: boolean
  references: boolean
  referenceVideo?: VideoPixelRange
  /** Models the configured gateways offer. Absent when an older service does not report them. */
  models?: string[]
  /** What the signed-in account pays. Absent where generation is paid for with somebody's own keys. */
  prices?: import('./mediaPrice').MediaPrices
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
