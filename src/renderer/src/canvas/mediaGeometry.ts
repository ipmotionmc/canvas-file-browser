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
