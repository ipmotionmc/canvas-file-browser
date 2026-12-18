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

/** Fit the creation pair above the editor. Apply the engine's minimum zoom
 * before computing the centre so the preview cannot drift outside the viewport. */
export function draftCamera(group: MediaRect, slot: MediaRect, width:number,height:number,panelHeight:number,currentZoom:number,minZoom:number) {
  const area={x:20,y:14,w:width-40,h:height-panelHeight-117}
  if(area.w<90 || area.h<52)return
  const z=Math.max(minZoom,Math.min(currentZoom,area.w/group.w,area.h/group.h))
  const axis=(start:number,size:number,target:number,span:number,room:number)=>{
    const center=start+size/2
    const slack=Math.max(0,(room/z-span)/2)
    return Math.max(target+span/2-slack,Math.min(center,target+span/2+slack))
  }
  return {
    ox:axis(group.x,group.w,slot.x,slot.w,area.w)-(area.x+area.w/2-width/2)/z,
    oy:axis(group.y,group.h,slot.y,slot.h,area.h)-(area.y+area.h/2-height/2)/z,
    z
  }
}

/** Frame the visible first layer, including the space occupied by labels in CSS
 * pixels. A large saved canvas can have substantial intentional empty margins. */
export function projectOverview(box: MediaRect, width: number, height: number, bottomInset: number,
  titles: boolean, captions: boolean, maxZoom: number, insets = { horizontal: 0, vertical: 0 }) {
  const available = Math.max(1, height - bottomInset)
  const margin = Math.min(60, Math.min(width, available) * .065)
  const side = Math.max(margin, Math.min(width * .1, insets.horizontal / 2))
  const vertical = Math.max(margin, Math.min(available * .12, insets.vertical / 2))
  const top = vertical + (titles ? Math.min(38, available * .1) : 0)
  const bottom = vertical + (captions ? Math.min(22, available * .08) : 0)
  const area = { x: side, y: top, w: Math.max(1, width - side * 2), h: Math.max(1, available - top - bottom) }
  return focusCamera(box, area, width, height, maxZoom * Math.max(box.w, box.h))
}
