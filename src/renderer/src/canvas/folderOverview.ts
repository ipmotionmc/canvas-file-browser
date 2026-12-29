import { defaultBoard } from '@core/skins'
import { assetRadius } from './assetSurface'
import { isCsv } from '@core/csvTable'
import { entryRevision, isPicture, isTextual, type Entry } from '@core/types'
import type { Node } from './engine'
import { paintSectionFrame } from './notes'
import { mediaBounds, type MediaRect } from './mediaGeometry'
import { paintFolderSurface } from './folderSurface'
import { paintOverviewTile, paintRegionPreview } from './overviewTiles'
import { paintAudio, paintSeed } from './seedCard'
import { frameBox, paintOrder } from './spatialLayout'

export function detailOpacity(size: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (size - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

export const FILE_HIT_PX = 12
const HIT_PADDING = 4

// Narrow cards get a few extra pixels on their short axis. Actual artwork always wins.
export function fileHitDistance(rect: MediaRect, x: number, y: number) {
  const dx = Math.max(0, rect.x - x, x - rect.x - rect.w)
  const dy = Math.max(0, rect.y - y, y - rect.y - rect.h)
  if (dx > Math.min(HIT_PADDING, Math.max(0, (24 - rect.w) / 2)) ||
      dy > Math.min(HIT_PADDING, Math.max(0, (24 - rect.h) / 2))) return Infinity
  return dx * dx + dy * dy
}

// The overview texture flattens the artwork, but a visible file still owns its pixels.
// Only walk the folder under the pointer. Never open a directory to answer a hit test.
export function overviewItemAt(dir: Node, frame: MediaRect, x: number, y: number,
  visible: (file: Node, rect: MediaRect) => MediaRect): { node: Node; rect: MediaRect } | null {
  if (!dir.children?.length) return null
  const scale = frame.w / dir.width
  const pad = HIT_PADDING / scale
  let best = Infinity
  const px = (x - frame.x) / scale + dir.originX, py = (y - frame.y) / scale + dir.originY
  let top: { node: Node; rect: MediaRect } | null = null
  // Equal z indices paint in array order. Check local bounds before projecting any media.
  for (const node of dir.children) {
    if (best === 0 && top && node.z < top.node.z) continue
    const left = node.pos.x + node.originX * node.s, upper = node.pos.y + node.originY * node.s
    const margin = node.kind === 'file' ? pad : 0
    if (px < left - margin || py < upper - margin || px > left + node.width * node.s + margin || py > upper + node.height * node.s + margin) continue
    const box = {
      x: frame.x + (left - dir.originX) * scale, y: frame.y + (upper - dir.originY) * scale,
      w: node.width * node.s * scale, h: node.height * node.s * scale,
    }
    const rect = node.kind === 'file' ? visible(node, box) : box
    const distance = node.kind === 'file' ? fileHitDistance(rect, x, y) : 0
    if (!Number.isFinite(distance) || distance > best || (distance === best && top && node.z < top.node.z)) continue
    if (distance > 0 && Math.max(rect.w, rect.h) < FILE_HIT_PX) continue
    top = { node, rect }
    best = distance
  }
  if (!top) return null
  if (top.node.kind === 'file') return top
  return overviewItemAt(top.node, top.rect, x, y, visible) ?? top
}

type Context = CanvasRenderingContext2D
export type Preview = (entry: Entry, edge: number, direct: boolean, seedExpires?: number) => ImageBitmap | HTMLImageElement | null
export type CoverLookup = (path: string) => Entry | undefined

function tile(ctx: Context, { x, y, w, h }: MediaRect, color: string) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, assetRadius(w, h))
  ctx.fillStyle = color
  ctx.fill()
}

// At this scale only show the document type. No file reads or illegibly small text.
export function paintMiniPage(ctx: Context, name: string, rect: MediaRect, colors = defaultBoard) {
  const { x, y, w, h } = rect
  const table = isCsv(name)
  tile(ctx, rect, table ? colors.mark : colors.border)
  if (Math.min(w, h) < 6) return
  tile(ctx, { x: x + 0.75, y: y + 0.75, w: w - 1.5, h: h - 1.5 }, colors.paper)
  const pad = Math.min(5, w * 0.1, h * 0.14)
  const left = x + pad,
    top = y + pad,
    width = w - pad * 2,
    height = h - pad * 2
  if (table) {
    const rows = Math.max(2, Math.min(6, Math.floor(height / 5)))
    const row = height / rows
    ctx.fillStyle = colors.mark
    ctx.fillRect(left, top, width, row)
    ctx.fillStyle = colors.border
    for (let i = 2; i <= rows; i++) ctx.fillRect(left, top + i * row - 0.8, width, 0.8)
    for (const col of [0.24, 0.63]) ctx.fillRect(left + col * width, top + row, 0.8, height - row)
  } else {
    const lines = Math.max(2, Math.min(7, Math.floor(height / 4)))
    const step = height / lines
    ctx.fillStyle = colors.body
    ctx.fillRect(left, top, width * 0.54, Math.min(2, step * 0.6))
    ctx.fillStyle = colors.line
    for (let i = 1; i < lines; i++)
      ctx.fillRect(
        left,
        top + i * step,
        width * (i === lines - 1 ? 0.68 : i % 2 ? 0.97 : 0.88),
        Math.min(1.5, step * 0.42)
      )
  }
}

function paintItem(ctx: Context, child: Node, rect: MediaRect, preview: Preview, direct: boolean, cover?: CoverLookup, colors = defaultBoard) {
  if (child.kind === 'dir') {
    paintFolderSurface(ctx, rect, false, false, false, colors)
    if (child.children) paintFolderOverview(ctx, child, rect, preview, false, cover, colors)
    else if (child.region) paintRegionPreview(ctx, rect, child.childCount, colors.dark)
    return
  }
  const entry = child.entry
  if (!entry) return
  const type = child.fileType
  if (entry.seed) {
    const ref = entry.seed.kind !== 'audio' && entry.seed.coverPath && cover?.(entry.seed.coverPath)
    return paintSeed(
      ctx,
      entry.seed,
      entry.name,
      mediaBounds(rect, child.seedRatio ?? 1, 1),
      ref ? preview(ref, Math.max(rect.w, rect.h), false) : null,
      null,
      false
    )
  }
  if (type === 'audio') {
    return paintAudio(
      ctx,
      child.seedRatio ? mediaBounds(rect, child.seedRatio, 1) : rect,
      entry.name,
      () => ''
    )
  }
  if (isTextual(type)) return paintMiniPage(ctx, entry.name, rect, colors)
  if (isPicture(type)) {
    const seed = entry.seedSlot && child.seedReveal && child.seedReveal.expires > performance.now()
      ? child.seedReveal : undefined
    const bitmap = preview(entry, Math.max(rect.w, rect.h), direct, seed?.expires)
    if (bitmap) {
      const revision = entryRevision(entry)
      if (child.mediaSize?.revision !== revision) child.mediaSize = { revision, width: bitmap.width, height: bitmap.height }
      const r = mediaBounds(rect, child.mediaSize.width, child.mediaSize.height)
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(r.x, r.y, r.w, r.h, assetRadius(r.w, r.h))
      ctx.clip()
      ctx.drawImage(bitmap, r.x, r.y, r.w, r.h)
      ctx.restore()
      return
    }
    if (seed && entry.seedSlot) {
      const ref = seed.card.coverPath && cover?.(seed.card.coverPath)
      return paintSeed(ctx, seed.card, entry.seedSlot.name, mediaBounds(rect, child.seedRatio ?? 1, 1),
        ref ? preview(ref, Math.max(rect.w, rect.h), false) : null, null, false)
    }
    const size = child.mediaSize?.revision === entryRevision(entry) ? child.mediaSize : null
    if (size) rect = mediaBounds(rect, size.width, size.height)
    else if (child.seedRatio) rect = mediaBounds(rect, child.seedRatio, 1)
  }
  paintOverviewTile(ctx, type, rect, colors.dark)
}

// Project the same frame boxes as the interactive renderer, including negative
// origins and z order. Headers never reserve space inside the projection.
export function paintFolderOverview(
  ctx: Context, node: Node, rect: MediaRect, preview: Preview, direct = true, cover?: CoverLookup, colors = defaultBoard
) {
  const { x, y, w, h } = rect
  if (Math.max(w,h) < 0.5) return
  const sx = w / node.width, sy = h / node.height
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(12, w * .075, h * .1))
  ctx.clip()
  for (const note of node.notes ?? []) if (note.section) paintSectionFrame(ctx, { x: x + (note.pos.x - node.originX) * sx, y: y + (note.pos.y - node.originY) * sy, w: note.width * sx, h: note.height * sy }, note.note.color, colors)
  if (node.children) {
    for (const child of paintOrder(node.children)) {
      const b = frameBox(child)
      const r = {
        x: x + (b.x - node.originX) * sx, y: y + (b.y - node.originY) * sy,
        w: b.width * sx, h: b.height * sy,
      }
      if (Math.max(r.w, r.h) >= .5) paintItem(ctx, child, r, preview, direct, cover, colors)
    }
  }
  ctx.restore()
}
