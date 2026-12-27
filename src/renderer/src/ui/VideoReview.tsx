import { useEffect, useRef, useState } from 'react'
import { MessageSquarePlus, Pencil, Send, Trash2, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { reviewToAgent } from '../agent/actions'
import { toast } from './ops'
import { VideoPlayer, type PlayerControl, type Shortcut } from './VideoPlayer'
import { readNotes, reviewPrompt, saveNotes, sortNotes, stamp, type ReviewNote } from './review'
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

/** The preview's player with a review list beside it. N pauses and starts a note at that moment; once the video has been
 * watched, the notes go into the agent's composer together, with the video mentioned. */
export function VideoReview({ entry, url, autoPlay, hints, onLoadedMetadata, onError }: Props) {
  const tr = useT()
  const key = entry.path
  const [notes, setNotes] = useState(() => readNotes(localStorage, key))
  const [open, setOpen] = useState(() => notes.length > 0)
  const [draft, setDraft] = useState<{ t: number; text: string } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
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
    setDraft(current => ({ t, text: current?.text ?? '' }))
  }
  function back(resume: boolean) {
    setDraft(null)
    control.current?.focus()
    if (resume) control.current?.play()
  }
  function keep() {
    if (!draft) return
    const text = draft.text.trim()
    if (text) change([...notes, { id: newId(), t: draft.t, text }])
    // Keep watching: the review is one pass through the video.
    back(!!text)
  }
  function send() {
    if (!notes.length) return
    if (!reviewToAgent(entry, video => reviewPrompt(video, notes))) return
    toast(tr('已把 {n} 条意见填入输入框').replace('{n}', String(notes.length)))
    control.current?.pause()
    setDraft(null)
    setEditing(null)
    change([])
  }
  const typing = (event: React.KeyboardEvent<HTMLTextAreaElement>, save: () => void, cancel: () => void) => {
    // The player and the preview leave text fields alone, so Esc here never closes the preview.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); save() }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() }
  }

  return <div className="pv-review" data-open={open || undefined}>
    <VideoPlayer label={entry.name} src={url} memory={entry.path} autoPlay={autoPlay} keys="window" hints={hints}
      control={control} review={{ marks: notes, annotate }}
      onEnded={() => { setFinished(true); if (notes.length) setOpen(true) }}
      onLoadedMetadata={onLoadedMetadata} onError={onError} />
    {open && <aside className="rv" aria-label={tr('审阅意见')}>
      <header>
        <strong>{tr('审阅意见')}</strong>
        {notes.length > 0 && <span className="rv-count">{notes.length}</span>}
        <button type="button" className="rv-icon" aria-label={tr('收起审阅意见')} title={tr('收起审阅意见')}
          onClick={() => { setOpen(false); setDraft(null); control.current?.focus() }}><X /></button>
      </header>

      {draft ? <div className="rv-draft">
        <time>{stamp(draft.t)}</time>
        <textarea ref={field} rows={3} value={draft.text} aria-label={tr('意见') + ' ' + stamp(draft.t)} placeholder={tr('写下这一刻的意见')}
          onChange={event => setDraft({ ...draft, text: event.target.value })}
          onKeyDown={event => typing(event, keep, () => back(false))} />
        <div className="rv-row">
          <small>{tr('Enter 保存并继续播放 · Esc 取消')}</small>
          <button type="button" onClick={() => back(false)}>{tr('取消')}</button>
          <button type="button" className="rv-save" disabled={!draft.text.trim()} onClick={keep}>{tr('保存')}</button>
        </div>
      </div> : <button type="button" className="rv-add" onClick={() => { control.current?.pause(); annotate(control.current?.time() ?? 0) }}>
        <MessageSquarePlus />{tr('在当前位置写意见')}<kbd>N</kbd>
      </button>}

      {notes.length ? <ol className="rv-list">
        {notes.map(note => <li key={note.id} data-editing={editing === note.id || undefined}>
          {editing === note.id ? <Edit note={note} save={text => {
            setEditing(null)
            change(text ? notes.map(n => n.id === note.id ? { ...n, text } : n) : notes.filter(n => n.id !== note.id))
          }} cancel={() => setEditing(null)} typing={typing} /> : <>
            <button type="button" className="rv-jump" title={tr('跳到 {t}').replace('{t}', stamp(note.t))}
              onClick={() => { control.current?.seek(note.t); control.current?.focus() }}>
              <time>{stamp(note.t)}</time><span>{note.text}</span>
            </button>
            <span className="rv-actions">
              <button type="button" className="rv-icon" aria-label={tr('编辑')} title={tr('编辑')} onClick={() => { setDraft(null); setEditing(note.id) }}><Pencil /></button>
              <button type="button" className="rv-icon" aria-label={tr('删除')} title={tr('删除')} onClick={() => change(notes.filter(n => n.id !== note.id))}><Trash2 /></button>
            </span>
          </>}
        </li>)}
      </ol> : !draft && <p className="rv-empty">{tr('看视频时按 N 或点「批注」，会暂停并记下当前时间。看完后一起发给 Agent。')}</p>}

      <footer>
        {finished && notes.length > 0 && <p>{tr('看完了，共 {n} 条意见').replace('{n}', String(notes.length))}</p>}
        <button type="button" className="rv-send" data-ready={finished || undefined} disabled={!notes.length} onClick={send}>
          <Send />{tr('填入 Agent 输入框')}
        </button>
      </footer>
    </aside>}
  </div>
}

function Edit({ note, save, cancel, typing }: {
  note: ReviewNote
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
  </div>
}
