import { ratios, type SeedCard } from '@core/seed'

const aspects = new Map<string, number>(ratios.map(ratio => {
  const [width, height] = ratio.split(':').map(Number)
  return [ratio, width / height]
}))

/** The same slot is used before and after the output thumbnail is decoded. */
export function seedAspect(kind?: string, ratio?: string) {
  return kind === 'audio' ? 2.5 : aspects.get(ratio ?? '') ?? 4 / 3
}

export function seedBounds(frame: MediaRect, seed: Pick<SeedCard, 'kind' | 'aspectRatio'>) {
  return mediaBounds(frame, seedAspect(seed.kind, seed.aspectRatio), 1)
}

export interface MediaRect { x: number; y: number; w: number; h: number }

/** Legacy layout rectangles are placement envelopes. The visible object and its
 * selection/hit area are the image itself, without letterboxing or a caption panel. */
export function mediaBounds(frame: MediaRect, width: number, height: number): MediaRect {
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return frame
  const scale = Math.min(frame.w / width, frame.h / height)
  const w = width * scale, h = height * scale
  return { x: frame.x + (frame.w - w) / 2, y: frame.y + frame.h - h, w, h }
}

export function mediaCaption(image: MediaRect): MediaRect {
  return { x: image.x, y: image.y + image.h + 4, w: image.w, h: 18 }
}

/** Keep the label and its click target within the gap below a thumbnail. */
export function fitMediaCaption(
  image: MediaRect,
  hits: readonly { sx: number; sy: number; sw: number; sh: number }[],
  start = 0
): MediaRect | null {
  const bottom = image.y + image.h
  const caption = mediaCaption(image)
  let edge = caption.y + caption.h
  for (let i = start; i < hits.length; i++) {
    const r = hits[i]
    if (r.sy >= edge || r.sy + r.sh <= bottom || r.sx >= image.x + image.w || r.sx + r.sw <= image.x) continue
    edge = r.sy
    if (edge - bottom < 15) return null
  }
  caption.y = Math.max(bottom, edge - caption.h)
  caption.h = edge - caption.y
  return caption
}
