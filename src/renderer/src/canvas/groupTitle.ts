import type { Locale } from '@core/preferences'
import type { Node } from './engine'
import { folderHeader, FOLDER_HEADER_HEIGHT, type HeaderRect } from './folderHeader'
import { detailOpacity } from './folderOverview'
import { frameBox, type Geometry, type SpatialNode } from './spatialLayout'

type Header = NonNullable<ReturnType<typeof folderHeader>>
export type GroupTitle = Header & { outside: boolean; opacity: number; scale: number }

// Test the title strip in the parent's coordinate space. Keep large directories
// linear by falling back to the reserved inner margin in dense layouts.
function hasRoomAbove(group: Node, fit: number, before?: Map<SpatialNode, Geometry>) {
  const parent = group.parent
  if (!parent || !parent.children || parent.children.length > 96) return false
  // A peer passing over a title must not flip it inside the frame mid-drag.
  const priorBox = (n: Node) => {
    const r = before?.get(n)
    return r ? { x: r.x + (r.originX ?? 0) * r.scale, y: r.y + (r.originY ?? 0) * r.scale,
      width: r.width, height: r.height } : frameBox(n)
  }
  const box = priorBox(group)
  const top = box.y - 32 / fit
  const origin = before?.get(parent)?.originY ?? parent.originY
  if (parent.parent && (top - origin) * fit < FOLDER_HEADER_HEIGHT) return false
  return !parent.children.some((peer) => {
    if (peer === group) return false
    const b = priorBox(peer)
    return b.x < box.x + box.width && b.x + b.width > box.x && b.y < box.y && b.y + b.height > top
  })
}

// Use the same zoom reference as the parent canvas. Clearance is evaluated
// at fit scale, so panning or crossing the menu threshold cannot flip a title.
export function groupTitle(group: Node, frame: HeaderRect, viewport: number, fit: number, width = frame.w,
  before?: Map<SpatialNode, Geometry>): GroupTitle | null {
  const x = Math.max(0, frame.x)
  const w = Math.min(viewport, frame.x + frame.w) - x
  if (w < 30) return null
  const zoom = width / (group.width * group.s * fit)
  const outside = hasRoomAbove(group, fit, before)
  // Ease the type scale between overview and full size for spacious outer titles.
  // Narrow, nested titles must still fit the folder's reserved top margin.
  const spacious = outside ? detailOpacity(frame.w, 120, 240) : 0
  const scale = Math.min(1.5, frame.w / 60, zoom + spacious * Math.max(0, Math.sqrt(zoom) - zoom))
  const opacity = detailOpacity(zoom, .52 - .15 * spacious, .74 - .12 * spacious) * detailOpacity(frame.w, 35, 65)
  if (!opacity) return null
  const header = folderHeader(frame, viewport)
  const center = frame.y + (outside ? -15 * scale : Math.min(10 * scale, frame.w * 0.073))
  // Only the text scales. Keep controls at least 24 CSS pixels high.
  const height = Math.max(header ? 24 : 0, (outside ? 30 : 18) * scale)
  const actions = header?.actions ?? []
  for (const a of actions) a.y = center - a.h / 2
  return { x, y: center - height / 2, w, h: height, actions, outside, opacity, scale }
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  node: Node,
  h: GroupTitle,
  active: boolean,
  tint: string,
  font: string,
  fit: (text: string, width: number) => string,
  dark = false,
  locale: Locale = 'zh-CN'
) {
  const { outside, scale } = h
  const w = h.w / scale
  const size = outside ? 12 + 2 * detailOpacity(w, 100, 220) : 10 + 2 * detailOpacity(w, 100, 180)
  const left = outside ? 3 : 5
  const right = active && !node.virtual ? Math.min(w, ...h.actions.map((a) => (a.x - h.x - 6) / scale)) : w
  const room = right - left - (outside ? 1 : 5)
  if (room < 16) return
  ctx.globalAlpha *= h.opacity
  // Only a separate leading sequence number is secondary. Dates, product
  // names and digits embedded in a name stay part of the title.
  const parts = /^(\d{1,3})\s+(.+)$/u.exec(node.name)
  const label = parts?.[2] ?? node.name
  let x = left
  if (room >= 80) {
    const length = outside ? 13 : 9
    ctx.beginPath()
    ctx.roundRect(x, -length / 2, 3.5, length, 1.75)
    ctx.fillStyle = active ? '#208572' : tint
    ctx.fill()
    x += 11
  }
  if (parts && room >= 62) {
    ctx.font = '600 12px ' + font
    ctx.fillStyle = dark ? '#a5b2c1' : active ? '#258474' : '#718096'
    ctx.fillText(parts[1], x, 0.5)
    x += ctx.measureText(parts[1]).width + 6
  }
  const group = node.generation
  const en = locale === 'en', tw = locale === 'zh-TW'
  const progress = group?.active ? group.active + (en ? ' running' : tw ? ' 項生成中' : ' 项生成中')
    : group?.issues ? group.issues + (en ? ' need attention' : tw ? ' 項需處理' : ' 项需处理') : ''
  const secondaryFont = (outside ? '12px ' : '11px ') + font
  ctx.font = secondaryFont
  const reserve = progress ? ctx.measureText(progress).width + 13 : 0
  const showProgress = !!progress && right - x - reserve >= 48 && scale >= .68
  ctx.font = '600 ' + size + 'px ' + font
  ctx.fillStyle = dark ? active ? '#76ddc1' : '#dbe0e8' : active ? '#16695e' : '#344155'
  const available = room - (x - left)
  const text = parts && room < 62 ? node.name : label
  const title = fit(text, available - (showProgress ? reserve : 0))
  ctx.fillText(title, x, 0)
  if (!showProgress && (title !== text || w < 124)) return
  x += ctx.measureText(title).width + 9
  const count = showProgress ? progress : node.state === 'error'
    ? (en ? 'Unavailable' : tw ? '讀取失敗' : '读取失败')
    : node.childCount + (en ? node.childCount === 1 ? ' item' : ' items' : tw ? ' 項' : ' 项')
  ctx.font = secondaryFont
  if (x + ctx.measureText(count).width > right - 4) return
  ctx.globalAlpha *= detailOpacity(scale, .68, .86)
  ctx.fillStyle = dark ? (showProgress ? (group?.active ? '#75d8be' : '#ffa579') : '#a4afbc') : showProgress ? (group?.active ? '#137966' : '#ad5730') : '#727f91'
  ctx.fillText(count, x, 0.5)
}

export function paintGroupTitle(
  ctx: CanvasRenderingContext2D,
  node: Node,
  h: GroupTitle,
  active: boolean,
  tint: string,
  font: string,
  fit: (text: string, width: number) => string,
  dark = false,
  locale: Locale = 'zh-CN'
) {
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.save()
  ctx.translate(h.x, h.y + h.h / 2)
  ctx.scale(h.scale, h.scale)
  paintLabel(ctx, node, h, active, tint, font, fit, dark, locale)
  ctx.restore()
}
