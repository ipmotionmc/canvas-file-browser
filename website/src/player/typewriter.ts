import type { Operation, ReplayMessage, TimeSegment } from '../../../src/core/operations'
import { presentationAt } from '../../../src/core/operations'

type TextEvent = { at: number; text: string }
type TextVersion = TextEvent & { glyphs: string[]; times: number[] }
type TextDraft = { sessionId: string; role: ReplayMessage['role']; text: string; events: TextEvent[] }
export type TypingCheckpoint = { time: number; texts: Record<string, string> }
export type TypingTracks = Map<string, TextVersion[]>

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const glyphsOf = (text: string) => Array.from(segmenter.segment(text), item => item.segment)
/** The collapsed request animates its visible excerpt, not thousands of hidden characters. */
export function presentedText({ role, text }: Pick<ReplayMessage, 'role' | 'text'>) {
  if (role !== 'user' || text.length <= 700) return text
  let end = 0, count = 0
  for (const part of segmenter.segment(text)) {
    end = part.index + part.segment.length
    if (++count === 150) break
  }
  return text.slice(0, end)
}

// A recorded submission only gives us the text, not keystroke timestamps.
// Redistribute its existing interval so a sentence break lasts longer than
// a letter in a filename. Preserve the last frame and the next reply's cue.
function pacePrompt(glyphs: string[], times: number[], from: number, start: number) {
  const end = times.at(-1)
  if (end === undefined || end <= start || glyphs.length - from < 2) return
  let weight = 0
  for (let i = from; i < glyphs.length; i++) {
    const previous = glyphs[i - 1] ?? ''
    if (/[。！？!?\n]/u.test(previous)) weight += 4
    else if (/[，、；：,;]/u.test(previous)) weight += 2.5
    else weight += /[a-zA-Z0-9]/.test(glyphs[i]) ? 0.72 : 1
    times[i] = weight
  }
  for (let i = from; i < glyphs.length - 1; i++) times[i] = start + (end - start) * (times[i] / weight)
  times[glyphs.length - 1] = end
}

const prefixLength = (a: string[], b: string[]) => {
  let length = 0
  while (length < a.length && length < b.length && a[length] === b[length]) length++
  return length
}
function lastAt<T>(items: T[], time: number, at: (item: T) => number): number {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (at(items[mid]) <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

/** Presentation-only smoothing. Every letter is gated by an observed message update.
 * Coalesce updates within one display frame to avoid quadratic per-token snapshots.
 * Canonical OPs, file changes and their source timestamps remain untouched. */
export function buildTypingTracks(operations: Operation[], segments: TimeSegment[]): TypingTracks {
  const drafts = new Map<string, TextDraft>()
  for (const op of operations) {
    if (op.type === 'message.created') {
      drafts.set(op.data.id, { sessionId: op.data.sessionId, role: op.data.role, text: '', events: [] })
    } else if (op.type !== 'message.text.appended' && op.type !== 'message.text.replaced') continue
    const draft = drafts.get(op.data.id)
    if (!draft) continue
    const text = op.type === 'message.text.appended' ? draft.text + op.data.text : op.data.text
    if (text === draft.text) continue
    draft.text = text
    const visible = presentedText({ role: draft.role, text })
    const at = presentationAt(segments, op.at), last = draft.events.at(-1)
    // Keep the last observation's exact time; never reveal a later token early.
    if (last && Math.floor(last.at / 16) === Math.floor(at / 16)) Object.assign(last, { at, text: visible })
    else draft.events.push({ at, text: visible })
  }
  const tracks: TypingTracks = new Map()
  const sessions = new Map<string, [string, TextDraft][]>()
  for (const entry of drafts) {
    if (!entry[1].events.length) continue
    const session = sessions.get(entry[1].sessionId) ?? []
    session.push(entry); sessions.set(entry[1].sessionId, session)
  }
  for (const messages of sessions.values()) {
    for (const [id, versions] of scheduleBurst(messages, 1).tracks) tracks.set(id, versions)
  }
  return tracks
}

/** One writer per session. Delayed text can never precede its recorded update. */
function scheduleBurst(messages: [string, TextDraft][], pace: number) {
  const tracks: TypingTracks = new Map()
  let end = 0
  for (const [id, { events, role }] of messages) {
    const count = glyphsOf(events.at(-1)!.text).length
    const budget = Math.min(4500, Math.max(700, count * 30)) * pace
    // Give short requests a discernible cadence even for a few glyphs.
    const interval = Math.min((role === 'user' ? 90 : 32) * pace, budget / Math.max(1, count))
    const gate = Math.max(events[0].at, tracks.size ? end + 180 * pace : 0)
    const deadline = Math.max(events.at(-1)!.at, gate) + budget
    const versions: TextVersion[] = []
    for (const event of events) {
      const glyphs = glyphsOf(event.text), previous = versions.at(-1)
      const common = previous ? prefixLength(previous.glyphs, glyphs) : 0
      const times = previous?.times.slice(0, common) ?? []
      const start = Math.max(event.at, gate, times.at(-1) ?? 0)
      let nextAt = start
      for (let i = common; i < glyphs.length; i++) { nextAt += interval; times.push(nextAt) }
      if (times.length && times.at(-1)! > deadline) {
        const from = Math.max(event.at, gate)
        const shown = lastAt(times, from, t => t) + 1
        const remaining = times.length - shown
        for (let i = shown; i < times.length; i++) times[i] = from + Math.max(0, deadline - from) * (i - shown + 1) / remaining
      }
      if (role === 'user') pacePrompt(glyphs, times, common, start)
      versions.push({ ...event, glyphs, times })
    }
    tracks.set(id, versions)
    end = Math.max(gate, ...versions.map(version => version.times.at(-1) ?? version.at))
  }
  return { tracks, end }
}

/** A queued reply has no bubble or cursor until its first character is due. */
export function messageIsVisible(message: ReplayMessage, tracks: TypingTracks, time: number, checkpoint: TypingCheckpoint) {
  if (Object.hasOwn(checkpoint.texts, message.id)) return true
  const versions = tracks.get(message.id)
  if (!versions) return true
  const first = versions.find(version => version.times.length > 0)
  return first ? time >= first.times[0] : true
}

/** Seeking installs a full-text checkpoint; resuming only types new observations. */
export function typedMessage(message: ReplayMessage, tracks: TypingTracks, time: number, checkpoint: TypingCheckpoint) {
  const textToShow = presentedText(message)
  const versions = tracks.get(message.id)
  if (!versions) return { text: textToShow, typing: false }
  const version = versions[lastAt(versions, time, value => value.at)]
  const checkpointText = presentedText({ role: message.role, text: checkpoint.texts[message.id] ?? '' })
  if (!version) return { text: checkpointText, typing: checkpointText !== textToShow }
  const available = version.text === textToShow
    ? version.glyphs.length
    : prefixLength(version.glyphs, glyphsOf(textToShow))
  const baseline = prefixLength(version.glyphs, glyphsOf(checkpointText))
  const count = Math.min(available, Math.max(baseline, lastAt(version.times, time, at => at) + 1))
  const text = version.glyphs.slice(0, count).join('')
  return { text, typing: text !== textToShow }
}

export function typingCheckpoint(time: number, messages: ReplayMessage[]): TypingCheckpoint {
  return { time, texts: Object.fromEntries(messages.map(m => [m.id, m.text])) }
}

// A seek into the middle of a draft must restore the same prefix, even
// though the recorded OP already contains the entire submitted request.
const fromStart = typingCheckpoint(0, [])
export function typingAt(
  messages: ReplayMessage[], tracks: TypingTracks, time: number, checkpoint: TypingCheckpoint
) {
  for (const message of messages) {
    const versions = tracks.get(message.id)
    const last = versions?.at(-1)?.times.at(-1)
    if (last === undefined || time >= last) continue
    const baseline = message.role === 'user' ? fromStart : checkpoint
    if (!messageIsVisible(message, tracks, time, baseline)) return { message, hidden: true, text: '' }
    const typed = typedMessage(message, tracks, time, baseline)
    if (typed.typing) return { message, hidden: false, text: typed.text }
  }
}

/** A brief gap between streamed tokens shouldn't flash a second activity
 * indicator. Debounce only the generic caption, never an actual tool row.
 * Use the presentation clock so pausing or scrubbing can't start a timer. */
export function activityCues(operations: Operation[], segments: TimeSegment[], tracks: TypingTracks) {
  const cues = new Map<string, number[]>()
  for (const op of operations) {
    if (op.type !== 'session.status.changed' && op.type !== 'message.created') continue
    const id = op.data.sessionId
    const times = cues.get(id) ?? []
    if (op.type === 'session.status.changed') times.push(presentationAt(segments, op.at))
    else {
      for (const version of tracks.get(op.data.id) ?? []) times.push(version.times.at(-1) ?? version.at)
    }
    cues.set(id, times)
  }
  for (const times of cues.values()) times.sort((a, b) => a - b)
  return (sessionId: string, time: number) => {
    const times = cues.get(sessionId)
    if (!times) return true
    const i = lastAt(times, time, at => at)
    return i < 0 || time - times[i] >= 250
  }
}
