import { create } from 'zustand'
import { agentBusy, type AgentSession } from '@core/agent'
import type { CanvasActivity } from '@core/canvasOps'

/**
 * Where somebody is on the canvas and what they do there: presence, not a change. Operations say what happened, in order, and
 * are kept; this is gone a moment after it. Everybody who can act gets one the same way, whatever told of it.
 */
export interface AgentCursor {
  id: string; name: string; color: string; paths: string[]; text: string; at: number
  /** Still at it. Otherwise it rests a moment, so that people see what was done, and goes. */
  busy: boolean
  /** The step that brought it here, or the canvas tools. Only the same one can end it. */
  by: string
  /** When that was begun. */
  began: number
  /** Fading out since. */
  leaving?: number
}

/** Dark enough for white text, and apart from each other for people who see fewer colours. */
export const CURSOR_COLORS = ['#2563eb', '#c2410c', '#0f766e', '#9333ea', '#be185d', '#4d7c0f', '#0e7490', '#a16207']
/** A conversation keeps its colour from one day to the next, unless one that is here already has it. */
export function cursorColor(id: string, taken: string[]) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  for (let i = 0; i < CURSOR_COLORS.length; i++) {
    const color = CURSOR_COLORS[(hash + i) % CURSOR_COLORS.length]
    if (!taken.includes(color)) return color
  }
  return CURSOR_COLORS[hash % CURSOR_COLORS.length]
}

export const useCursors = create<{ cursors: AgentCursor[] }>(() => ({ cursors: [] }))
const FADE = 450
/** Kept while a conversation works, since its cursor comes and goes. */
const colors = new Map<string, string>()

function put(id: string, next: Pick<AgentCursor, 'name' | 'paths' | 'text' | 'busy' | 'by' | 'began'>) {
  if (!colors.has(id)) colors.set(id, cursorColor(id, [...colors.values()]))
  useCursors.setState(({ cursors }) => {
    const old = cursors.find(c => c.id === id), cursor = { id, color: colors.get(id)!, ...next, at: Date.now() }
    return { cursors: old ? cursors.map(c => c === old ? cursor : c) : [...cursors, cursor] }
  })
}
export function removeCursor(id: string) {
  const { cursors } = useCursors.getState(), leaving = Date.now()
  if (!cursors.some(c => c.id === id && !c.leaving)) return
  useCursors.setState({ cursors: cursors.map(c => c.id === id ? { ...c, leaving } : c) })
  setTimeout(() => useCursors.setState(({ cursors }) => ({ cursors: cursors.filter(c => c.id !== id || c.leaving !== leaving) })), FADE)
}
/** Its conversation is over. What it did last can still be seen for as long as after any other step. */
function settle(id: string) {
  if (useCursors.getState().cursors.some(c => c.id === id && c.busy)) useCursors.setState(({ cursors }) => ({ cursors: cursors.map(c => c.id === id ? { ...c, busy: false, at: Date.now() } : c) }))
}
/** What it does turned out to be something else, such as a file that was not there before. */
export function renameWork(id: string, text: string) {
  useCursors.setState(({ cursors }) => ({ cursors: cursors.map(c => c.id === id && c.text !== text ? { ...c, text } : c) }))
}

const CANVAS = 'canvas'
/** An agent works on the canvas itself, with canvas_look and canvas_edit. */
export function showActivity({ actor, state, paths, text }: CanvasActivity) {
  if (state === 'working') { if (paths.length) put(actor.id, { name: actor.name, paths, text, busy: true, by: CANVAS, began: Date.now() }); return }
  const old = useCursors.getState().cursors.find(c => c.id === actor.id)
  // By now it may be at a file the agent works on by itself.
  if (!old || old.leaving || old.by !== CANVAS) return
  // Nothing was done there, so there is nothing to look at. Steps before the one that failed count.
  if (state === 'failed' && !paths.length) removeCursor(actor.id)
  else put(actor.id, { name: actor.name, paths: paths.length ? paths : old.paths, text: old.text, busy: false, by: CANVAS, began: old.began })
}

const VERBS = { edit: '修改', read: '读取', image: '查看', list: '查看' } as const
const absolute = (cwd: string, path: string) => /^([/\\]|[a-z]:)/i.test(path) ? path : cwd.replace(/[/\\]+$/, '') + (cwd.includes('\\') ? '\\' : '/') + path.replace(/^\.[/\\]?/, '')
const trimmed = (path: string) => path.replace(/(?<=.)[/\\]+$/, '')

/** A step that has run for longer may have ended unheard. It must not hold back what came after it. */
const LONG = 60_000
/** The file an agent is at with its own tools, such as one it writes: what is still going on, else what was done last. Nothing for commands that name none. */
export function workingFile(session: Pick<AgentSession, 'cwd' | 'messages'>) {
  let last: AgentSession['messages'][number] | undefined
  for (let i = session.messages.length - 1; i >= 0 && i >= session.messages.length - 30; i--) {
    const message = session.messages[i], { role, step, state, at, steering } = message
    // What the user adds on the way does not end what is being done.
    if (role === 'user' && !steering) break
    if (role !== 'tool' || !step?.targets?.length || !(step.kind in VERBS)) continue
    if (!last) last = message
    if (state === 'running' && (message === last || Date.now() - at < LONG)) { last = message; break }
  }
  if (!last?.step?.targets) return
  const { id, step, state, at, endedAt } = last
  return { step: id, paths: step.targets!.slice(0, 20).map(p => trimmed(absolute(session.cwd, p))), text: VERBS[step.kind as keyof typeof VERBS], state, began: at, at: endedAt ?? at }
}

/** Older than this, a step is history: a project that is opened again does not replay it. */
const RECENT = 5000

/** Follows agents that work directly on files, step by step. Between steps, and while one waits for the user, there is nothing to point at. */
export function followSessions(root: string, sessions: AgentSession[], shown: Map<string, string>) {
  for (const id of colors.keys()) if (!sessions.some(s => s.id === id && agentBusy(s.status))) colors.delete(id)
  for (const session of sessions) {
    if (session.projectRoot !== root) continue
    if (!agentBusy(session.status)) { shown.delete(session.id); settle(session.id); continue }
    const work = workingFile(session)
    if (!work) continue
    // A step that waits for the user's word is not under way. It comes back once it is.
    const busy = work.state === 'running' && session.status !== 'waiting', key = [work.step, work.paths.length, work.state, busy].join(' ')
    if (shown.get(session.id) === key) continue
    shown.set(session.id, key)
    const old = useCursors.getState().cursors.find(c => c.id === session.id), same = old?.by === work.step
    if (work.state === 'failed') { if (same) removeCursor(session.id); continue }
    if (!busy && Date.now() - work.at > RECENT && !same) continue
    // Conversations tell of their steps a little later than the canvas tools do. What was begun last is where the agent is.
    if (old?.by === CANVAS && !old.leaving && work.began < old.began) continue
    // The end of a step does not take back that its file was new.
    put(session.id, { name: session.title, paths: work.paths, text: same && old!.text === '新建' ? old!.text : work.text, busy, by: work.step, began: work.began })
  }
}
