import type { MediaRect } from './mediaGeometry'

interface Trip<T> { node: T; actor: string; from: MediaRect; to: MediaRect; start: number; duration: number; together: number }
/** Time for the cursor to get to the first item before it picks it up. */
const LEAD = 340
const ease = (k: number) => k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2
const same = (a: MediaRect, b: MediaRect) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6

/**
 * Shows an agent's change the way a hand would make it: the cursor takes an item, carries it over and sizes it.
 * Places are final from the start. Only the drawing lags behind, so saving, hit tests and pictures are never in between.
 */
export class AgentMotion<T extends object> {
  private trips = new Map<T, Trip<T>>()
  private last = new Map<string, number>()
  private groups = 0

  get size() { return this.trips.size }
  clear() { this.trips.clear(); this.last.clear() }

  /** `zoom` turns the folder's units into pixels, so that a long way takes a little longer. */
  start(actor: string, items: { node: T; from: MediaRect; to: MediaRect }[], time: number, zoom: number) {
    const moving = items.filter(i => !same(i.from, i.to))
    if (!moving.length) return
    const [first] = moving, f = first.to.w / first.from.w, dx = first.to.x - first.from.x * f, dy = first.to.y - first.from.y * f
    // Items that keep their arrangement are carried in one go, the rest one after the other in reading order.
    const together = moving.every(({ from, to }) => Math.abs(to.w - from.w * f) < 1e-3 * to.w && Math.abs(to.x - from.x * f - dx) < 1e-3 * to.w && Math.abs(to.y - from.y * f - dy) < 1e-3 * to.w)
    if (!together) moving.sort((a, b) => Math.abs(a.to.y - b.to.y) > Math.min(a.to.h, b.to.h) / 2 ? a.to.y - b.to.y : a.to.x - b.to.x)
    const gap = Math.min(170, 1700 / moving.length)
    let start = Math.max(time + LEAD, (this.last.get(actor) ?? 0) + gap)
    const group = ++this.groups
    for (const { node, from, to } of moving) {
      const far = Math.hypot(to.x + to.w / 2 - from.x - from.w / 2, to.y + to.h / 2 - from.y - from.h / 2) * zoom
      this.trips.set(node, { node, actor, from: this.at(node, time) ?? from, to, start, duration: 440 + Math.min(320, far * .5), together: together ? group : 0 })
      this.last.set(actor, start)
      if (!together) start += gap
    }
  }

  /** Where an item is drawn right now, in its folder's units. Nothing once it has arrived. */
  at(node: T, time: number): MediaRect | undefined {
    const trip = this.trips.get(node)
    if (!trip) return
    const k = (time - trip.start) / trip.duration
    if (k >= 1) { this.trips.delete(node); return }
    if (k <= 0) return trip.from
    const e = ease(k), { from, to } = trip, mix = (a: number, b: number) => a + (b - a) * e
    return { x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) }
  }

  /** On its way right now, not only waiting for the cursor. */
  moving(node: T, time: number) { const trip = this.trips.get(node); return !!trip && time > trip.start && time < trip.start + trip.duration }

  /** What an agent's cursor holds: the item it took last. It holds the corner of something it only sizes. */
  held(actor: string, time: number): { node: T; rect: MediaRect; corner: boolean; key: string } | undefined {
    let found: Trip<T> | undefined
    for (const trip of this.trips.values()) {
      if (trip.actor !== actor || time >= trip.start + trip.duration) continue
      // Before the first one is picked up, the cursor is already on its way there.
      if (!found || (trip.start <= time ? trip.start > found.start || found.start > time : found.start > time && trip.start < found.start)) found = trip
    }
    if (!found) return
    const rect = this.at(found.node, time)
    if (!rect) return
    const { from, to } = found, resized = Math.abs(to.w - from.w) > .02 * from.w
    return { node: found.node, rect, corner: resized && Math.hypot(to.x - from.x, to.y - from.y) < .02 * from.w, key: String(found.start) + found.together }
  }

  /** When everything has arrived. */
  end() { return Math.max(0, ...[...this.trips.values()].map(t => t.start + t.duration)) }
  active(time: number) {
    for (const [node, trip] of this.trips) if (time >= trip.start + trip.duration) this.trips.delete(node)
    return this.trips.size > 0
  }
}
