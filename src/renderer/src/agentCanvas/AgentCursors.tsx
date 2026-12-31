import { useEffect, useRef } from 'react'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { engine } from '../App'
import { useAgent } from '../agent/store'
import { followSessions, removeCursor, renameWork, useCursors, type AgentCursor } from './cursors'
import './agentCursors.css'

const TRAVEL = 520, CARRY = 320, EDGE = 14, LINE = 27, RING = 5
/** How long a cursor rests where something was done. */
const REST = 2000
/** Files moved on the disk are gone for a moment, and a new one takes a moment to appear. */
const GAP = 600, LATE = 6000
const ease = (k: number) => 1 - (1 - k) ** 3
interface Trip { at: string; start: number; time: number; dx: number; dy: number; x: number; y: number; /** Still there at this time. */ last: number; rest?: number }

/**
 * Everybody who works on the canvas, on top of it: a pointer that glides to what they work on, and a line around that. It is
 * there while something is done and a moment longer, never where there is nothing to point at.
 */
export function AgentCursors({ root }: { root: string }) {
  const tr = useT()
  const cursors = useCursors(s => s.cursors)
  const still = usePreferences(s => s.settings.reduceMotion)
  const marks = useRef(new Map<string, HTMLElement>()), rings = useRef(new Map<string, HTMLElement>())
  /** Where a cursor came from, relative to where it goes, so that it arrives even while the camera moves. */
  const trips = useRef(new Map<string, Trip>())
  /** Work on something that does not exist yet, by its paths. */
  const awaited = useRef(new Map<string, string>())
  const current = useRef(cursors)
  current.current = cursors

  useEffect(() => {
    const shown = new Map<string, string>()
    const follow = () => followSessions(root, useAgent.getState().sessions, shown)
    follow()
    const off = useAgent.subscribe(follow)
    return () => { off(); useCursors.setState({ cursors: [] }) }
  }, [root])

  const place = useRef<() => boolean>(() => false)
  place.current = () => {
    let moving = false
    const time = performance.now(), spots = new Map<string, number>(), outside: { x: number; y: number }[] = [], done: string[] = []
    for (const cursor of current.current) {
      const mark = marks.current.get(cursor.id), ring = rings.current.get(cursor.id)
      if (!mark) continue
      const goal = engine?.cursorPlace(cursor.paths, cursor.id)
      let trip = trips.current.get(cursor.id)
      // Fading out it still goes with the canvas, and that is all it does.
      if (cursor.leaving && (!goal || !trip)) continue
      // It ended while nobody could see it, in a window that was hidden.
      if (!cursor.busy && !cursor.leaving && Date.now() - cursor.at > LATE && (!trip || time - trip.last > LATE / 2)) { done.push(cursor.id); continue }
      if (goal?.there !== true && engine?.lacks(cursor.paths)) awaited.current.set(cursor.id, cursor.paths.join('\n'))
      if (!goal) {
        if (trip && time - trip.last > GAP) { mark.removeAttribute('data-on'); ring?.removeAttribute('data-on'); trips.current.delete(cursor.id) }
        if (trip) moving = true
        if (!cursor.busy) moving = true
        continue
      }
      if (goal.there && awaited.current.get(cursor.id) === cursor.paths.join('\n')) {
        awaited.current.delete(cursor.id)
        if (cursor.text === '修改') queueMicrotask(() => renameWork(cursor.id, '新建'))
      }
      // Several agents at one place stand side by side.
      const spot = Math.round(goal.x / 40) + ':' + Math.round(goal.y / 40), beside = spots.get(spot) ?? 0
      spots.set(spot, beside + 1)
      goal.x += beside * 26; goal.y += beside * 30
      // A new place to go, or the next item to take.
      const at = goal.held ?? cursor.at + '\n' + goal.on
      if (!trip || (trip.at !== at && !cursor.leaving)) {
        const from = trip ?? { x: goal.x + 60, y: goal.y + 50 }
        trip = { at, start: still ? -Infinity : time, time: goal.held && trip ? CARRY : TRAVEL, dx: from.x - goal.x, dy: from.y - goal.y, x: 0, y: 0, last: time }
        trips.current.set(cursor.id, trip)
      }
      trip.last = time
      const k = Math.min(1, (time - trip.start) / trip.time), rest = 1 - ease(k)
      if (k < 1 || goal.held || !cursor.busy || cursor.leaving) moving = true
      // It has arrived and nothing is under way any more: from here it rests, then goes.
      if (k < 1 || goal.held || cursor.busy) trip.rest = undefined
      else if (time - (trip.rest ??= time) > REST) done.push(cursor.id)
      trip.x = goal.x + trip.dx * rest; trip.y = goal.y + trip.dy * rest
      // Work outside the visible part is pointed at from the edge.
      const x = Math.max(EDGE, Math.min(goal.width - EDGE * 2, trip.x))
      let y = Math.max(EDGE, Math.min(goal.height - EDGE * 2, trip.y))
      const away = Math.hypot(x - trip.x, y - trip.y) > 4
      if (away) {
        // Many agents outside on the same side: their names stay readable.
        for (let n = 0; n < outside.length && outside.some(o => Math.abs(o.x - x) < 180 && Math.abs(o.y - y) < LINE); n++) y = (y + LINE) % (goal.height - EDGE * 2)
        outside.push({ x, y })
      }
      mark.toggleAttribute('data-away', k === 1 && away)
      mark.toggleAttribute('data-left', x > goal.width - 190)
      mark.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`
      mark.toggleAttribute('data-on', true)
      if (!ring) continue
      // Around what it is at. What it carries is marked well enough by being carried.
      ring.toggleAttribute('data-on', !!goal.box && !away && k > .5)
      if (goal.box) {
        ring.style.transform = `translate(${(goal.box.x - RING).toFixed(1)}px,${(goal.box.y - RING).toFixed(1)}px)`
        ring.style.width = (goal.box.w + RING * 2).toFixed(1) + 'px'; ring.style.height = (goal.box.h + RING * 2).toFixed(1) + 'px'
      }
    }
    if (done.length) queueMicrotask(() => done.forEach(removeCursor))
    return moving
  }

  useEffect(() => {
    for (const id of trips.current.keys()) if (!cursors.some(c => c.id === id)) trips.current.delete(id)
    for (const id of awaited.current.keys()) if (!cursors.some(c => c.id === id)) awaited.current.delete(id)
    if (!cursors.length) return
    let frame = 0
    const step = () => { frame = place.current() ? requestAnimationFrame(step) : 0 }
    step()
    // Something new on the canvas may be what a cursor waits for.
    const off = engine?.subscribePaint(() => { if (!frame) step() })
    return () => { cancelAnimationFrame(frame); off?.() }
  }, [cursors])

  const open = (cursor: AgentCursor) => {
    const agent = useAgent.getState()
    agent.select(cursor.id)
    if (agent.view === 'workspace') agent.setView('split')
  }
  return <div className="agent-cursors">
    {cursors.map(cursor => <i key={cursor.id} className="agent-focus" aria-hidden data-busy={cursor.busy ? '' : undefined} data-leaving={cursor.leaving ? '' : undefined} style={{ '--cursor': cursor.color } as React.CSSProperties}
      ref={ring => { if (ring) rings.current.set(cursor.id, ring); else rings.current.delete(cursor.id) }} />)}
    {cursors.map(cursor => <div key={cursor.id} className="agent-cursor" data-leaving={cursor.leaving ? '' : undefined} style={{ '--cursor': cursor.color } as React.CSSProperties}
      ref={mark => { if (mark) marks.current.set(cursor.id, mark); else marks.current.delete(cursor.id) }}>
      <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true"><path d="M2.2 1.6 17.4 9.4c.9.5.8 1.8-.2 2.1l-6.3 1.8-3.2 5.8c-.5.9-1.9.7-2.1-.3L.9 2.8c-.2-.9.6-1.6 1.3-1.2Z" /></svg>
      <button type="button" title={tr('打开这个对话')} onClick={() => open(cursor)}>
        <b>{cursor.name}</b>{cursor.text && <span>{tr(cursor.text)}</span>}
      </button>
    </div>)}
  </div>
}
