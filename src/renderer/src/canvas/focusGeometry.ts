import type { MediaRect } from './mediaGeometry'

/** Screen space left clear by the top bar, bottom dock and external filename. */
export function focusArea(width: number, height: number, caption = 0): MediaRect {
  const side = Math.min(56, width * .1), top = Math.min(84, height * .2)
  const bottom = Math.min(88 + caption, height * .3)
  return { x: side, y: top, w: Math.max(1, width - side * 2), h: Math.max(1, height - top - bottom) }
}

export function withinFocusArea(rect: MediaRect, area: MediaRect) {
  return rect.x >= area.x - .01 && rect.y >= area.y - .01 &&
    rect.x + rect.w <= area.x + area.w + .01 && rect.y + rect.h <= area.y + area.h + .01
}

/** Target the visible long edge, while fitting both dimensions into the usable viewport. */
export function focusCamera(rect: MediaRect, area: MediaRect, width: number, height: number, preferredSize: number) {
  const z = Math.min(preferredSize / Math.max(rect.w, rect.h), area.w / rect.w, area.h / rect.h)
  return {
    ox: rect.x + rect.w / 2 - (area.x + area.w / 2 - width / 2) / z,
    oy: rect.y + rect.h / 2 - (area.y + area.h / 2 - height / 2) / z,
    z,
  }
}
