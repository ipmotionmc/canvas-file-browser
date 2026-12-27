import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, MessageSquarePlus, PenLine, Pencil, Send, Trash2, Undo2, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { reviewToAgent } from '../agent/actions'
import { toast } from './ops'
import { VideoPlayer, type PlayerControl, type Shortcut } from './VideoPlayer'
import { readNotes, reviewPrompt, saveNotes, shotName, sortNotes, stamp, type ReviewNote, type Stroke } from './review'
import { captureFrames } from './reviewShots'
import './videoReview.css'

interface Props {
  entry: Entry
  url: string
  autoPlay: boolean
  hints: Shortcut[]
  onLoadedMetadata: (video: HTMLVideoElement) => void
  onError: () => void
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
/** Clicks on the pen's buttons must not take focus from the note being written, or editing it would end. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()
const SHOTS = '审阅截图'
/** The composer takes 24 files at most: the video and one screenshot per note. */
const MOST = 23

/** The preview's player with a review list beside it. N pauses and starts a note at that moment, and the pen circles what
 * it is about on the frame. Once the video has been watched, the notes go into the agent's composer together, each with a
 * screenshot of its frame saved in the project. */
export function VideoReview({ entry, url, autoPlay, hints, onLoadedMetadata, onError }: Props) {
  const tr = useT()
  const key = entry.path
  const [notes, setNotes] = useState(() => readNotes(localStorage, key))
  const [open, setOpen] = useState(() => notes.length > 0)
  const [draft, setDraft] = useState<{ t: number; text: string; strokes: Stroke[] } | null>(null)
  const [editing, setEditing] = useState<{ id: string; strokes: Stroke[] } | null>(null)
  // The note whose drawing is shown on the paused frame, after going to it from the list.
  const [shown, setShown] = useState<string | null>(null)
  const [paused, setPaused] = useState(true)
  const [finished, setFinished] = useState(false)
  const [busy, setBusy] = useState(false)
  const control = useRef<PlayerControl>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  function change(next: ReviewNote[]) {
    const sorted = sortNotes(next)
    setNotes(sorted)
    saveNotes(localStorage, key, sorted)
  }
  // N again while a note is open moves it to the new moment and keeps what was written.
  useEffect(() => { if (draft) field.current?.focus() }, [draft?.t])

  function annotate(t: number) {
    setOpen(true)
    setEditing(null)
    setShown(null)
    setDraft(current => ({ t, text: current?.text ?? '', strokes: current && Math.abs(current.t - t) < 0.05 ? current.strokes : [] }))
  }
  function back(resume: boolean) {
    setDraft(null)
    control.current?.focus()
    if (resume) control.current?.play()
  }
  function keep() {
    if (!draft) return
    const text = draft.text.trim()
    if (text) change([...notes, { id: newId(), t: draft.t, text, ...(draft.strokes.length ? { strokes: draft.strokes } : {}) }])
    // Keep watching: the review is one pass through the video.
    back(!!text)
  }
  function edit(note: ReviewNote) {
    setDraft(null)
    setShown(null)
    setEditing({ id: note.id, strokes: note.strokes ?? [] })
    control.current?.seek(note.t)
  }
  async function send() {
    if (!notes.length || busy) return
    if (notes.length > MOST) { toast(tr('一次最多发送 {n} 条意见，请删减后再发').replace('{n}', String(MOST)), { kind: 'bad' }); return }
    setBusy(true)
    control.current?.pause()
    try {
      let shots: string[] = []
      // Only the desktop host can write into the project.
      if (window.desktop?.saveImages) {
        const frames = await captureFrames(url, notes)
        const dir = entry.path.slice(0, Math.max(entry.path.lastIndexOf('/'), entry.path.lastIndexOf('\\')))
        const saved = await window.desktop.saveImages(dir, SHOTS, notes.map((note, i) => ({ name: shotName(entry.name, note.t), data: frames[i] })))
        if (!saved.ok) throw new Error(saved.error)
        shots = saved.paths
      }
      const sent = reviewToAgent(entry, shots, mentionOf =>
        reviewPrompt(mentionOf(entry.path), notes, Object.fromEntries(shots.map((path, i) => [notes[i].id, mentionOf(path)]))))
      if (!sent) return
      toast(tr('已把 {n} 条意见填入输入框').replace('{n}', String(notes.length)))
      setDraft(null)
      setEditing(null)
      setShown(null)
      change([])
    } catch (error) {
      toast(tr('截图没有保存：') + (error instanceof Error ? error.message : String(error)), { kind: 'bad' })
    } finally { setBusy(false) }
  }
  const typing = (event: React.KeyboardEvent<HTMLTextAreaElement>, save: () => void, cancel: () => void) => {
    // The player and the preview leave text fields alone, so Esc here never closes the preview.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); save() }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() }
  }

  const ink = !paused ? null
    : draft ? <Ink strokes={draft.strokes} onDraw={strokes => setDraft({ ...draft, strokes })} />
    : editing ? <Ink strokes={editing.strokes} onDraw={strokes => setEditing({ ...editing, strokes })} />
    : shown ? <Ink strokes={notes.find(note => note.id === shown)?.strokes ?? []} />
    : null

  return <div className="pv-review" data-open={open || undefined}>
    <VideoPlayer label={entry.name} src={url} memory={entry.path} autoPlay={autoPlay} keys="window" hints={hints}
      control={control} review={{ marks: notes, annotate }} overlay={ink}
      onPlay={() => { setPaused(false); setShown(null) }} onPause={() => setPaused(true)}
      // A note is about the frame on screen: moving to another frame while writing it moves the note there.
      onSeeked={video => { if (video.paused) setDraft(current => current && Math.abs(current.t - video.currentTime) > 0.01 ? { ...current, t: video.currentTime } : current) }}
      onEnded={() => { setFinished(true); if (notes.length) setOpen(true) }}
      onLoadedMetadata={onLoadedMetadata} onError={onError} />
    {open && <aside className="rv" aria-label={tr('审阅意见')}>
      <header>
        <strong>{tr('审阅意见')}</strong>
        {notes.length > 0 && <span className="rv-count">{notes.length}</span>}
        <button type="button" className="rv-icon" aria-label={tr('收起审阅意见')} title={tr('收起审阅意见')}
          onClick={() => { setOpen(false); setDraft(null); setEditing(null); control.current?.focus() }}><X /></button>
      </header>

      {draft ? <div className="rv-draft">
        <time>{stamp(draft.t)}</time>
        <textarea ref={field} rows={3} value={draft.text} aria-label={tr('意见') + ' ' + stamp(draft.t)} placeholder={tr('写下这一刻的意见')}
          onChange={event => setDraft({ ...draft, text: event.target.value })}
          onKeyDown={event => typing(event, keep, () => back(false))} />
        <Pen strokes={draft.strokes} change={strokes => setDraft({ ...draft, strokes })} />
        <div className="rv-row">
          <small>{tr('Enter 保存并继续播放 · Esc 取消')}</small>
          <button type="button" onClick={() => back(false)}>{tr('取消')}</button>
          <button type="button" className="rv-save" disabled={!draft.text.trim()} onClick={keep}>{tr('保存')}</button>
        </div>
      </div> : <button type="button" className="rv-add" onClick={() => { control.current?.pause(); annotate(control.current?.time() ?? 0) }}>
        <MessageSquarePlus />{tr('在当前位置写意见')}<kbd>N</kbd>
      </button>}

      {notes.length ? <ol className="rv-list">
        {notes.map(note => <li key={note.id} data-editing={editing?.id === note.id || undefined} data-shown={shown === note.id || undefined}>
          {editing?.id === note.id ? <Edit note={note} strokes={editing.strokes} setStrokes={strokes => setEditing({ ...editing, strokes })} save={text => {
            setEditing(null)
            change(text ? notes.map(n => n.id === note.id ? { ...n, text, strokes: editing.strokes } : n) : notes.filter(n => n.id !== note.id))
          }} cancel={() => setEditing(null)} typing={typing} /> : <>
            <button type="button" className="rv-jump" title={tr('跳到 {t}').replace('{t}', stamp(note.t))}
              onClick={() => { setDraft(null); control.current?.seek(note.t); setShown(note.id); control.current?.focus() }}>
              <time>{stamp(note.t)}</time>
              <span>{note.text}{note.strokes?.length ? <PenLine className="rv-drawn" aria-label={tr('有圈画')} /> : null}</span>
            </button>
            <span className="rv-actions">
              <button type="button" className="rv-icon" aria-label={tr('编辑')} title={tr('编辑')} onClick={() => edit(note)}><Pencil /></button>
              <button type="button" className="rv-icon" aria-label={tr('删除')} title={tr('删除')} onClick={() => {
                if (shown === note.id) setShown(null)
                change(notes.filter(n => n.id !== note.id))
              }}><Trash2 /></button>
            </span>
          </>}
        </li>)}
      </ol> : !draft && <p className="rv-empty">{tr('看视频时按 N 或点「批注」，会暂停并记下当前时间，还可以用笔在画面上圈出重点。看完后一起发给 Agent，每条都带当时的截图。')}</p>}

      <footer>
        {finished && notes.length > 0 && <p>{tr('看完了，共 {n} 条意见').replace('{n}', String(notes.length))}</p>}
        <button type="button" className="rv-send" data-ready={finished || undefined} disabled={!notes.length || busy} onClick={() => void send()}>
          {busy ? <LoaderCircle className="step-spin" /> : <Send />}{busy ? tr('正在保存截图…') : tr('填入 Agent 输入框')}
        </button>
      </footer>
    </aside>}
  </div>
}

/** The pen layer over the paused frame. Without `onDraw` it only shows a note's drawing. */
function Ink({ strokes, onDraw }: { strokes: Stroke[]; onDraw?: (strokes: Stroke[]) => void }) {
  const box = useRef<SVGSVGElement>(null)
  const [line, setLine] = useState<Stroke | null>(null)
  const at = (event: React.PointerEvent) => {
    const rect = box.current!.getBoundingClientRect()
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)]
  }
  const drawing = !!onDraw
  return <svg ref={box} className="rv-ink" data-drawing={drawing || undefined} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden
    onMouseDown={drawing ? keepFocus : undefined}
    onPointerDown={event => {
      if (!drawing || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      setLine(at(event))
    }}
    onPointerMove={event => {
      if (!line) return
      const [x, y] = at(event)
      if (Math.hypot(x - line[line.length - 2], y - line[line.length - 1]) < 0.002) return
      setLine([...line, x, y])
    }}
    onPointerUp={() => {
      // A tap leaves a dot.
      if (line && onDraw) onDraw([...strokes, line.length >= 4 ? line : [...line, ...line]])
      setLine(null)
    }}
    onPointerCancel={() => setLine(null)}
    onClick={drawing ? event => event.stopPropagation() : undefined}
    onDoubleClick={drawing ? event => event.stopPropagation() : undefined}>
    {[...strokes, ...(line ? [line] : [])].map((points, i) =>
      <polyline key={i} points={points.reduce((all, v, j) => all + (j % 2 ? ',' : j ? ' ' : '') + v, '')} />)}
  </svg>
}

function Pen({ strokes, change }: { strokes: Stroke[]; change: (strokes: Stroke[]) => void }) {
  const tr = useT()
  return <div className="rv-pen">
    <PenLine />
    <span>{strokes.length ? tr('已圈画 {n} 笔').replace('{n}', String(strokes.length)) : tr('在画面上拖动，用笔圈出重点')}</span>
    {strokes.length > 0 && <>
      <button type="button" className="rv-icon" aria-label={tr('撤销一笔')} title={tr('撤销一笔')} onMouseDown={keepFocus} onClick={() => change(strokes.slice(0, -1))}><Undo2 /></button>
      <button type="button" className="rv-icon" aria-label={tr('清除圈画')} title={tr('清除圈画')} onMouseDown={keepFocus} onClick={() => change([])}><Trash2 /></button>
    </>}
  </div>
}

function Edit({ note, strokes, setStrokes, save, cancel, typing }: {
  note: ReviewNote
  strokes: Stroke[]
  setStrokes: (strokes: Stroke[]) => void
  save: (text: string) => void
  cancel: () => void
  typing: (event: React.KeyboardEvent<HTMLTextAreaElement>, save: () => void, cancel: () => void) => void
}) {
  const tr = useT()
  const [text, setText] = useState(note.text)
  const done = useRef(false)
  const finish = (value: string | null) => {
    if (done.current) return
    done.current = true
    if (value === null) cancel()
    else save(value.trim())
  }
  return <div className="rv-draft">
    <time>{stamp(note.t)}</time>
    <textarea autoFocus rows={3} value={text} aria-label={tr('意见') + ' ' + stamp(note.t)}
      onFocus={event => event.currentTarget.setSelectionRange(text.length, text.length)}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => typing(event, () => finish(text), () => finish(null))}
      onBlur={() => finish(text)} />
    <Pen strokes={strokes} change={setStrokes} />
  </div>
}
