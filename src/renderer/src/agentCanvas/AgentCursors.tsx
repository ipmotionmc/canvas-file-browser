import { useEffect, useRef } from 'react'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { engine } from '../App'
import { useAgent } from '../agent/store'
import { followSessions, useCursors, type AgentCursor } from './cursors'
import './agentCursors.css'

const TRAVEL = 520, CARRY = 320, EDGE = 14, LINE = 27
const ease = (k: number) => 1 - (1 - k) ** 3

/** One pointer per conversation, on top of the canvas. It glides to what that agent works on and follows the camera. */
export function AgentCursors({ root }: { root: string }) {
  const tr = useT()
  const cursors = useCursors(s => s.cursors)
  const still = usePreferences(s => s.settings.reduceMotion)
  const marks = useRef(new Map<string, HTMLElement>())
  /** Where a cursor came from, relative to where it goes, so that it arrives even while the camera moves. */
  const trips = useRef(new Map<string, { at: string; start: number; time: number; dx: number; dy: number; x: number; y: number }>())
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
    const time = performance.now(), spots = new Map<string, number>(), outside: { x: number; y: number }[] = []
    for (const cursor of current.current) {
      const mark = marks.current.get(cursor.id)
      // Files that have just gone somewhere else, or are not shown: it stays where it was.
      const goal = engine?.cursorPoint(cursor.paths, cursor.id) ?? (trips.current.has(cursor.id) ? null : engine?.cursorPoint([root]))
      if (!mark || !goal) continue
      // Several agents at one place stand side by side.
      const spot = Math.round(goal.x / 40) + ':' + Math.round(goal.y / 40), beside = spots.get(spot) ?? 0
      spots.set(spot, beside + 1)
      goal.x += beside * 26; goal.y += beside * 30
      let trip = trips.current.get(cursor.id)
      // A new place to go, or the next item to take.
      const at = goal.key || String(cursor.at)
      if (goal.key) moving = true
      if (!trip || trip.at !== at) {
        const from = trip ?? { x: goal.x + 60, y: goal.y + 50 }
        trip = { at, start: still ? -Infinity : time, time: goal.key && trip ? CARRY : TRAVEL, dx: from.x - goal.x, dy: from.y - goal.y, x: 0, y: 0 }
        trips.current.set(cursor.id, trip)
      }
      const k = Math.min(1, (time - trip.start) / trip.time), rest = 1 - ease(k)
      if (k < 1) moving = true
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
      mark.style.visibility = 'visible'
    }
    return moving
  }

  useEffect(() => {
    for (const id of trips.current.keys()) if (!cursors.some(c => c.id === id)) trips.current.delete(id)
    if (!cursors.length) return
    let frame = 0
    const step = () => { frame = place.current() ? requestAnimationFrame(step) : 0 }
    step()
    const off = engine?.subscribePaint(() => { if (!frame) place.current() })
    return () => { cancelAnimationFrame(frame); off?.() }
  }, [cursors])

  const open = (cursor: AgentCursor) => {
    const agent = useAgent.getState()
    agent.select(cursor.id)
    if (agent.view === 'workspace') agent.setView('split')
  }
  return <div className="agent-cursors">
    {cursors.map(cursor => <div key={cursor.id} className="agent-cursor" data-leaving={cursor.leaving ? '' : undefined} style={{ '--cursor': cursor.color } as React.CSSProperties}
      ref={mark => { if (mark) marks.current.set(cursor.id, mark); else marks.current.delete(cursor.id) }}>
      <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true"><path d="M2.2 1.6 17.4 9.4c.9.5.8 1.8-.2 2.1l-6.3 1.8-3.2 5.8c-.5.9-1.9.7-2.1-.3L.9 2.8c-.2-.9.6-1.6 1.3-1.2Z" /></svg>
      <button type="button" title={tr('打开这个对话')} onClick={() => open(cursor)}>
        <b>{cursor.name}</b>{cursor.text && <span>{tr(cursor.text)}</span>}
      </button>
    </div>)}
  </div>
}
