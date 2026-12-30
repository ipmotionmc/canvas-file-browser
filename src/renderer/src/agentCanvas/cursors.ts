import { create } from 'zustand'
import { agentBusy, type AgentSession } from '@core/agent'
import type { CanvasActivity } from '@core/canvasOps'

export interface AgentCursor { id: string; name: string; color: string; paths: string[]; text: string; at: number; /** Fading out since. */ leaving?: number }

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
const FADE = 1800

function put(id: string, next: Pick<AgentCursor, 'name' | 'paths' | 'text'>) {
  useCursors.setState(({ cursors }) => {
    const old = cursors.find(c => c.id === id), others = cursors.filter(c => c !== old)
    const cursor = { id, color: old?.color ?? cursorColor(id, others.map(c => c.color)), ...next, at: Date.now() }
    return { cursors: old ? cursors.map(c => c === old ? cursor : c) : [...others, cursor] }
  })
}
export function removeCursor(id: string) {
  const { cursors } = useCursors.getState(), leaving = Date.now()
  if (!cursors.some(c => c.id === id && !c.leaving)) return
  useCursors.setState({ cursors: cursors.map(c => c.id === id ? { ...c, leaving } : c) })
  setTimeout(() => useCursors.setState(({ cursors }) => ({ cursors: cursors.filter(c => c.id !== id || c.leaving !== leaving) })), FADE)
}

/** An agent works on the canvas itself. */
export function showActivity({ actor, state, paths, text }: CanvasActivity) {
  const old = useCursors.getState().cursors.find(c => c.id === actor.id)
  if (state === 'working' && paths.length) put(actor.id, { name: actor.name, paths, text })
  else if (old && !old.leaving) put(actor.id, { name: actor.name, paths: paths.length && state === 'done' ? paths : old.paths, text: '' })
}

const VERBS = { edit: '修改', read: '读取', image: '查看', list: '查看' } as const
const absolute = (cwd: string, path: string) => /^([/\\]|[a-z]:)/i.test(path) ? path : cwd.replace(/[/\\]+$/, '') + (cwd.includes('\\') ? '\\' : '/') + path.replace(/^\.[/\\]?/, '')

/** The file an agent is at with its own tools, such as one it writes. Nothing for commands that name none. */
export function workingFile(session: Pick<AgentSession, 'cwd' | 'messages'>) {
  for (let i = session.messages.length - 1; i >= 0 && i >= session.messages.length - 30; i--) {
    const { id, role, step, state } = session.messages[i]
    if (role === 'user') return
    if (role !== 'tool' || !step?.targets?.length || !(step.kind in VERBS)) continue
    const paths = step.targets.slice(0, 20).map(p => absolute(session.cwd, p))
    return { key: id + ':' + paths.length, paths, text: state === 'running' ? VERBS[step.kind as keyof typeof VERBS] : '' }
  }
}

/** Follows agents that work directly on files. Their cursor stays until they are done. */
export function followSessions(root: string, sessions: AgentSession[], shown: Map<string, string>) {
  for (const session of sessions) {
    if (session.projectRoot !== root) continue
    if (!agentBusy(session.status)) { shown.delete(session.id); removeCursor(session.id); continue }
    // One that waits for the user says so, wherever its cursor is.
    const old = useCursors.getState().cursors.find(c => c.id === session.id), waiting = session.status === 'waiting'
    const at = workingFile(session) ?? (waiting ? { key: 'waiting', paths: old?.paths ?? [session.cwd], text: '' } : undefined)
    const text = waiting ? '等待你确认' : at?.text ?? '', key = at && at.key + text
    if (!at || shown.get(session.id) === key) continue
    shown.set(session.id, key!)
    put(session.id, { name: session.title, paths: at.paths, text })
  }
}
