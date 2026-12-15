import { defaultBoard } from '@core/skins'
import { entryRevision, type Entry } from '@core/types'
import type { Node } from './engine'
import { REVEAL_MS } from './mediaReveal'
import { detailOpacity, paintFolderOverview, type CoverLookup, type Preview } from './folderOverview'
import type { MediaRect } from './mediaGeometry'

type Tile = {
  canvas: HTMLCanvasElement
  previous?: { canvas: HTMLCanvasElement; start: number }
  frame: number
  seedExpires?: number
  covers?: Map<string, string | undefined>
  coverRevision?: number
  missing: Set<string>
  requests: { entry: Entry; ratio: number }[]
  cursor: number
  dirty: boolean
  originX: number
  originY: number
  width: number
  height: number
}

type Request = (entry: Entry, edge: number) => void

// The texture contains only the artwork. Selection, headers and hit testing
// stay live. One resolution per directory, promoted only after a pinch ends.
export class FolderTextures {
  colors = defaultBoard
  private tiles = new Map<Node, Tile>()
  private fading = new Set<Tile>()
  private time?: number
  private frame = 0
  private pixels = 0
  private builds = 0
  private buildTime = 0
  private buildLimit = 2
  private deferred = false
  private evicted = false
  nextExpiry = Infinity

  get needsFrame() {
    // An overfull cache cannot converge by continuously rebuilding its first row.
    return !!this.fading.size || (this.deferred && !this.evicted && this.builds > 0)
  }
  private visible = 0
  private pixelDemand = 0
  private divisor = 1
  private coverRevision = 0
  constructor(private maxPixels = 4 * 1024 * 1024) {}

  beginFrame(time?: number) {
    this.frame++
    this.deferred = this.evicted = false
    this.nextExpiry = Infinity
    this.time = time
    for (const tile of this.fading) {
      if (time === undefined || tile.frame < this.frame - 1 || time - tile.previous!.start >= REVEAL_MS)
        this.endFade(tile)
    }
    // Estimate memory from the previous visible set, including cache misses.
    // Without this, a Retina viewport can evict its own first row every frame.
    const demand = this.pixelDemand
    while (this.divisor < 8 && demand > this.maxPixels * this.divisor ** 2) this.divisor *= 2
    while (this.divisor > 1 && demand < .8 * this.maxPixels * (this.divisor / 2) ** 2) this.divisor /= 2
    this.buildLimit = Math.max(2, Math.min(10, Math.ceil(this.visible / 12)))
    this.builds = this.buildTime = this.visible = this.pixelDemand = 0
  }
  get size() { return this.tiles.size }

  // An image can change outside the folder that uses it. Recheck the paths
  // of visible tiles lazily after a listing changes, never on every frame.
  coversChanged() { this.coverRevision++ }

  clear() {
    for (const node of this.tiles.keys()) this.remove(node)
    this.divisor = 1
    this.visible = this.pixelDemand = 0
  }

  invalidate(node: Node) {
    // A parent may already have composited the contents of this folder.
    for (let n: Node | null = node; n; n = n.parent) this.remove(n)
  }

  imageReady(entry: Entry) {
    const key = entryRevision(entry)
    for (const tile of this.tiles.values()) if (tile.missing.has(key)) tile.dirty = true
  }

  private release(canvas: HTMLCanvasElement) {
    this.pixels -= canvas.width * canvas.height
    canvas.width = canvas.height = 0
  }

  private endFade(tile: Tile) {
    if (!tile.previous) return
    this.release(tile.previous.canvas)
    tile.previous = undefined
    this.fading.delete(tile)
  }

  private remove(node: Node) {
    const tile = this.tiles.get(node)
    if (!tile) return
    this.tiles.delete(node)
    this.endFade(tile)
    this.release(tile.canvas)
  }

  private build(node: Node, w: number, h: number, resolution: number, peek: Preview, cover?: CoverLookup) {
    const edge = Math.max(w, h)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w / edge * resolution))
    canvas.height = Math.max(1, Math.round(h / edge * resolution))
    const ctx = canvas.getContext?.('2d')
    if (!ctx) return
    const { originX, originY, width, height } = node
    const tile: Tile = { frame: this.frame, originX, originY, width, height, canvas, missing: new Set(), requests: [], cursor: 0, dirty: false }
    // Cull at texture resolution. A tile first seen at 2px must still have
    // its artwork when reused at 100px in the same resolution tier.
    const logicalEdge = Math.min(resolution, 160)
    w = w / edge * logicalEdge
    h = h / edge * logicalEdge
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
    paintFolderOverview(ctx, node, { x:0, y:0, w, h }, (entry, size, direct, seedExpires) => {
      const bitmap = peek(entry, size * edge / logicalEdge, direct)
      if (!bitmap) {
        if (seedExpires !== undefined) tile.seedExpires = Math.min(tile.seedExpires ?? Infinity, seedExpires)
        tile.missing.add(entryRevision(entry))
        if (direct) tile.requests.push({ entry, ratio: size / logicalEdge })
      }
      return bitmap
    }, true, cover ? path => {
      const ref = cover(path)
      tile.coverRevision = this.coverRevision
      tile.covers ??= new Map()
      tile.covers.set(path, ref && entryRevision(ref))
      return ref
    } : undefined, this.colors)
    // Only blend an on-screen arrival. Never retain stale artwork across
    // invalidations, or evict a useful directory just to animate a replacement.
    const old = this.tiles.get(node)
    const area = canvas.width * canvas.height
    if (old?.dirty && old.frame === this.frame - 1 && this.time !== undefined && this.pixels + area <= this.maxPixels) {
      tile.previous = { canvas: old.canvas, start: this.time }
      this.fading.add(tile)
    } else this.remove(node)
    this.tiles.set(node, tile)
    this.pixels += area
    while (this.pixels > this.maxPixels && this.fading.size) this.endFade(this.fading.values().next().value!)
    while (this.pixels > this.maxPixels || this.tiles.size > 320) {
      this.evicted = true
      this.remove(this.tiles.keys().next().value!)
    }
    return this.tiles.get(node)
  }

  draw(ctx: CanvasRenderingContext2D, node: Node, rect: MediaRect, dpr: number,
    settled: boolean, peek: Preview, request: Request, cover?: CoverLookup) {
    if (!node.children?.length) return
    const { x, y, w, h } = rect
    const edge = Math.max(w, h)
    if (edge < .5) return
    const native = edge * dpr <= 128 ? 128 : edge * dpr <= 256 ? 256 : 512
    this.visible++
    this.pixelDemand += native * Math.max(1, Math.round(native * Math.min(w, h) / edge))
    const resolution = Math.max(64, native / this.divisor)
    let tile = this.tiles.get(node)
    if (tile?.covers && tile.coverRevision !== this.coverRevision) {
      tile.coverRevision = this.coverRevision
      for (const [path, revision] of tile.covers) {
        const ref = cover?.(path)
        if ((ref && entryRevision(ref)) !== revision) {
          this.remove(node)
          tile = undefined
          break
        }
      }
    }
    if (tile && (tile.originX !== node.originX || tile.originY !== node.originY ||
        tile.width !== node.width || tile.height !== node.height)) {
      this.remove(node)
      tile = undefined
    }
    if (tile?.seedExpires !== undefined && performance.now() >= tile.seedExpires) tile.dirty = true
    const current = tile && Math.max(tile.canvas.width, tile.canvas.height)
    const resize = current && (resolution > current || (this.divisor > 1 && resolution < current))
    // Spend spare time on cold tiles at rest. Never reallocate a warm tile
    // mid-gesture, even when the visible set crosses a density threshold.
    const needsBuild = !tile || (settled && !tile.previous && (resize || tile.dirty))
    if (needsBuild &&
        this.builds < (settled ? this.buildLimit : 2) && (this.builds < 2 || this.buildTime < 2)) {
      const start = performance.now()
      this.builds++
      tile = this.build(node, w, h, resolution, peek, cover)
      this.buildTime += performance.now() - start
    } else if (needsBuild && settled) this.deferred = true
    if (tile?.seedExpires !== undefined && tile.seedExpires > performance.now())
      this.nextExpiry = Math.min(this.nextExpiry, tile.seedExpires)
    if (!tile) {
      // No empty frame while waiting for a build slot or without a 2D surface.
      paintFolderOverview(ctx, node, rect, (entry, size, direct) => {
        const bitmap = peek(entry, size, direct)
        if (!bitmap && direct && settled) request(entry, size)
        return bitmap
      }, true, cover, this.colors)
      return
    }
    this.tiles.delete(node)
    this.tiles.set(node, tile)
    tile.frame = this.frame
    if (tile.previous) {
      const fade = detailOpacity(this.time! - tile.previous.start, 0, REVEAL_MS)
      const alpha = ctx.globalAlpha
      ctx.globalAlpha = alpha * (1 - fade ** 4)
      ctx.drawImage(tile.previous.canvas, x, y, w, h)
      ctx.globalAlpha = alpha * fade
      ctx.drawImage(tile.canvas, x, y, w, h)
      ctx.globalAlpha = alpha
    } else ctx.drawImage(tile.canvas, x, y, w, h)
    if (!settled || tile.dirty) return
    // Rotate through misses so a failed or queued preview cannot starve later files.
    const count = tile.requests.length
    for (let i = 0; i < Math.min(8, count); i++) {
      const item = tile.requests[tile.cursor++ % count]
      request(item.entry, item.ratio * edge)
    }
  }
}
