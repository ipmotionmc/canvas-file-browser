import { defaultBoard } from '@core/skins'
import type { Locale } from '@core/preferences'
import type { Node } from './engine'
import { folderHeader, type HeaderRect } from './folderHeader'
import { detailOpacity } from './folderOverview'

type Header = NonNullable<ReturnType<typeof folderHeader>>
export type GroupTitle = Header & { outside: boolean; opacity: number; scale: number }

// Keep every title in the strip above its frame, including nested and manually
// positioned folders. Never scan siblings or move a saved frame to fit a label.
export function groupTitle(group: Node, frame: HeaderRect, viewport: number, fit: number,
  width = frame.w): GroupTitle | null {
  // A title belongs to the corner of its folder. It leaves the view with it instead of sliding along the edge.
  const { x, w } = frame
  if (Math.min(viewport, x + w) - Math.max(0, x) < 30) return null
  const zoom = width / (group.width * group.s * fit)
  const spacious = detailOpacity(frame.w, 120, 240)
  const scale = Math.min(1.5, frame.w / 60, zoom + spacious * Math.max(0, Math.sqrt(zoom) - zoom))
  const opacity = detailOpacity(zoom, .52 - .15 * spacious, .74 - .12 * spacious) * detailOpacity(frame.w, 35, 65)
  if (!opacity) return null
  const header = folderHeader(frame, viewport)
  // The entire pointer target (including hover actions) stays outside too.
  const height = Math.max(header ? 24 : 0, 26 * scale)
  const center = frame.y - height / 2
  const actions = header?.actions ?? []
  for (const a of actions) a.y = center - a.h / 2
  return { x, y: center - height / 2, w, h: height, actions, outside: true, opacity, scale }
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  node: Node,
  h: GroupTitle,
  active: boolean,
  tint: string,
  font: string,
  fit: (text: string, width: number) => string,
  colors = defaultBoard,
  locale: Locale = 'zh-CN'
) {
  const { scale } = h
  const w = h.w / scale
  const size = 12 + 2 * detailOpacity(w, 100, 220)
  const left = 3
  const right = active && !node.virtual ? Math.min(w, ...h.actions.map((a) => (a.x - h.x - 6) / scale)) : w
  const room = right - left - 1
  if (room < 16) return
  ctx.globalAlpha *= h.opacity
  // Only a separate leading sequence number is secondary. Dates, product
  // names and digits embedded in a name stay part of the title.
  const parts = /^(\d{1,3})\s+(.+)$/u.exec(node.name)
  const label = parts?.[2] ?? node.name
  let x = left
  if (room >= 80) {
    const length = 13
    ctx.beginPath()
    ctx.roundRect(x, -length / 2, 3.5, length, 1.75)
    ctx.fillStyle = active ? colors.focus : tint
    ctx.fill()
    x += 11
  }
  if (parts && room >= 62) {
    ctx.font = '600 12px ' + font
    ctx.fillStyle = active ? colors.focus : colors.secondary
    ctx.fillText(parts[1], x, 0.5)
    x += ctx.measureText(parts[1]).width + 6
  }
  const group = node.generation
  const en = locale === 'en', tw = locale === 'zh-TW'
  const progress = group?.active ? group.active + (en ? ' running' : tw ? ' 項生成中' : ' 项生成中')
    : group?.issues ? group.issues + (en ? ' need attention' : tw ? ' 項需處理' : ' 项需处理') : ''
  const secondaryFont = '12px ' + font
  ctx.font = secondaryFont
  const reserve = progress ? ctx.measureText(progress).width + 13 : 0
  const showProgress = !!progress && right - x - reserve >= 48 && scale >= .68
  ctx.font = '600 ' + size + 'px ' + font
  ctx.fillStyle = active ? colors.focus : colors.title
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
  ctx.fillStyle = showProgress ? (group?.active ? colors.focus : colors.warning) : colors.secondary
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
  colors = defaultBoard,
  locale: Locale = 'zh-CN'
) {
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.save()
  ctx.translate(h.x, h.y + h.h / 2)
  ctx.scale(h.scale, h.scale)
  paintLabel(ctx, node, h, active, tint, font, fit, colors, locale)
  ctx.restore()
}
