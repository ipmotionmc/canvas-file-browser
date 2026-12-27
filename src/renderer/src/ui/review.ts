/** Review notes on a video: what the viewer said, and where in the video they said it.
 * Kept per file on this machine, so closing the preview or restarting does not lose a half-finished review. */
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
/** A pen line drawn on the paused frame: x, y pairs from 0 to 1 across the picture. */
export type Stroke = number[]
export interface ReviewNote { id: string; t: number; text: string; strokes?: Stroke[] }

const NOTES = 'video-review-v1', LIMIT = 100

function all(storage: StorageAccess): Record<string, { notes: ReviewNote[]; at: number }> {
  try {
    const saved = JSON.parse(storage.getItem(NOTES) || 'null')
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  } catch { return {} }
}

const valid = (note: Partial<ReviewNote> | null | undefined): note is ReviewNote =>
  typeof note?.id === 'string' && Number.isFinite(note.t) && typeof note.text === 'string' && !!note.text.trim()
const inFrame = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1

/** Lines that can be drawn: at least two points, all on the picture. Stored to four places, plenty for a 4K frame. */
export function cleanStrokes(strokes: unknown): Stroke[] {
  if (!Array.isArray(strokes)) return []
  return strokes.filter((line): line is Stroke => Array.isArray(line) && line.length >= 4 && line.length % 2 === 0 && line.every(inFrame))
    .slice(0, 200).map(line => line.slice(0, 4000).map(v => Math.round(v * 10000) / 10000))
}
function clean(note: ReviewNote): ReviewNote {
  const strokes = cleanStrokes(note.strokes)
  const { strokes: _, ...rest } = note
  return strokes.length ? { ...rest, strokes } : rest
}

/** In the order they happen in the video. Two notes at one moment keep the order they were written in. */
export const sortNotes = (notes: ReviewNote[]) => notes.map((note, i) => [note, i] as const)
  .sort(([a, i], [b, j]) => a.t - b.t || i - j).map(([note]) => note)

export function readNotes(storage: StorageAccess, key: string): ReviewNote[] {
  const notes = all(storage)[key]?.notes
  return Array.isArray(notes) ? sortNotes(notes.filter(valid).map(clean)) : []
}

export function saveNotes(storage: StorageAccess, key: string, notes: ReviewNote[], now = Date.now()) {
  const files = all(storage)
  const kept = sortNotes(notes.filter(valid).map(clean))
  if (kept.length) files[key] = { notes: kept, at: now }
  else if (key in files) delete files[key]
  else return
  const keys = Object.keys(files)
  if (keys.length > LIMIT) for (const old of keys.sort((a, b) => (files[a].at || 0) - (files[b].at || 0)).slice(0, keys.length - LIMIT)) delete files[old]
  try { storage.setItem(NOTES, JSON.stringify(files)) } catch { /* Storage may be full or disabled. */ }
}

/** A moment precise to a tenth of a second, such as 00:12.4 or 1:02:03.5. */
export function stamp(seconds: number) {
  const tenths = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 10 + 1e-6)
  const s = Math.floor(tenths / 10), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  const rest = String(s % 60).padStart(2, '0') + '.' + (tenths % 10)
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + rest : String(m).padStart(2, '0') + ':' + rest
}

/** The name of a note's screenshot, such as 片头 00-12.4.png. No colons, which Finder and Windows refuse. */
export function shotName(video: string, t: number) {
  const stem = video.replace(/\.[^.]+$/, '') || video
  return `${stem} ${stamp(t).replace(/:/g, '-')}.png`
}

/** What goes into the agent's composer: the video, mentioned the way the composer mentions files, then every note at its
 * moment with the frame it is about. `shots` holds each note's screenshot mention, by note id. */
export function reviewPrompt(video: string, notes: ReviewNote[], shots: Record<string, string> = {}) {
  const sorted = sortNotes(notes.filter(valid))
  const lines = sorted.map((note, i) => {
    const [first, ...more] = note.text.trim().split(/\r?\n/)
    const shot = shots[note.id] ? '\n   截图 ' + shots[note.id] : ''
    return [`${i + 1}. ${stamp(note.t)} ${first.trim()}`, ...more.map(line => '   ' + line.trim()).filter(line => line.trim())].join('\n') + shot
  })
  const shown = sorted.some(note => shots[note.id])
  const drawn = sorted.some(note => shots[note.id] && note.strokes?.length)
  const about = shown ? '每条附当时画面的截图' + (drawn ? '，截图中的红色笔迹是审阅时圈出的重点' : '') + '。' : ''
  return `审阅 ${video}，共 ${sorted.length} 条意见（时间点为视频中的位置），请逐条处理。${about}\n${lines.join('\n')}`
}
