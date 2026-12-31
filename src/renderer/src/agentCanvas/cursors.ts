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

function put(id: string, next: Pick<AgentCursor, 'name' | 'paths' | 'text' | 'busy'>) {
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
  if (useCursors.getState().cursors.some(c => c.id === id && c.busy)) useCursors.setState(({ cursors }) => ({ cursors: cursors.map(c => c.id === id ? { ...c, busy: false } : c) }))
}
/** What it does turned out to be something else, such as a file that was not there before. */
export function renameWork(id: string, text: string) {
  useCursors.setState(({ cursors }) => ({ cursors: cursors.map(c => c.id === id && c.text !== text ? { ...c, text } : c) }))
}

/** An agent works on the canvas itself, with canvas_look and canvas_edit. */
export function showActivity({ actor, state, paths, text }: CanvasActivity) {
  if (state === 'working') { if (paths.length) put(actor.id, { name: actor.name, paths, text, busy: true }); return }
  const old = useCursors.getState().cursors.find(c => c.id === actor.id)
  if (!old || old.leaving) return
  // Nothing was done there, so there is nothing to look at. Steps before the one that failed count.
  if (state === 'failed' && !paths.length) removeCursor(actor.id)
  else put(actor.id, { name: actor.name, paths: paths.length ? paths : old.paths, text: old.text, busy: false })
}

const VERBS = { edit: '修改', read: '读取', image: '查看', list: '查看' } as const
const absolute = (cwd: string, path: string) => /^([/\\]|[a-z]:)/i.test(path) ? path : cwd.replace(/[/\\]+$/, '') + (cwd.includes('\\') ? '\\' : '/') + path.replace(/^\.[/\\]?/, '')
const trimmed = (path: string) => path.replace(/(?<=.)[/\\]+$/, '')

/** The file an agent is at with its own tools, such as one it writes. Nothing for commands that name none. */
export function workingFile(session: Pick<AgentSession, 'cwd' | 'messages'>) {
  for (let i = session.messages.length - 1; i >= 0 && i >= session.messages.length - 30; i--) {
    const { id, role, step, state, at, endedAt } = session.messages[i]
    if (role === 'user') return
    if (role !== 'tool' || !step?.targets?.length || !(step.kind in VERBS)) continue
    const paths = step.targets.slice(0, 20).map(p => trimmed(absolute(session.cwd, p)))
    return { key: id + ':' + paths.length, paths, text: VERBS[step.kind as keyof typeof VERBS], busy: state === 'running', at: endedAt ?? at }
  }
}

/** Older than this, a step is history: a project that is opened again does not replay it. */
const RECENT = 5000

/** Follows agents that work directly on files, step by step. Between steps, and while one waits for the user, there is nothing to point at. */
export function followSessions(root: string, sessions: AgentSession[], shown: Map<string, string>) {
  for (const session of sessions) {
    if (session.projectRoot !== root) continue
    if (!agentBusy(session.status)) { shown.delete(session.id); colors.delete(session.id); settle(session.id); continue }
    const work = workingFile(session), key = work && work.key + (work.busy ? '' : ' done')
    if (!work || shown.get(session.id) === key) continue
    shown.set(session.id, key!)
    if (!work.busy && Date.now() - work.at > RECENT) continue
    // The end of a step does not take back that its file was new.
    const old = useCursors.getState().cursors.find(c => c.id === session.id), same = old?.text === '新建' && old.paths.join('\n') === work.paths.join('\n')
    put(session.id, { name: session.title, paths: work.paths, text: same ? old.text : work.text, busy: work.busy })
  }
}
