import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AArrowDown, AArrowUp, Ban, PenLine, Trash2 } from 'lucide-react'
import { INSET, LINE, NOTE_COLORS, NOTE_LIMITS } from '@core/canvasNotes'
import { engine } from '../App'
import { NOTE_DOTS } from '../canvas/notes'
import { useT } from '../preferences/i18n'
import { useUi } from './store'
import './noteTools.css'

const names: Record<string, string> = { blue: '蓝色', green: '绿色', yellow: '黄色', purple: '紫色', red: '红色', gray: '灰色' }

/** What lies over a selected area or text: the field while it is written, a few tools otherwise. */
export function NoteTools() {
  const note = useUi(s => s.note)
  const hidden = useUi(s => s.mode !== 'canvas' || !!s.preview || s.browser === 'visible')
  if (!note) return null
  return note.editing ? <Field key={note.id} note={note} /> : hidden ? null : <Tools key={note.id} note={note} />
}
type Props = { note: NonNullable<ReturnType<typeof useUi.getState>['note']> }

function Field({ note }: Props) {
  const tr = useT()
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(note.text)
  const section = note.kind === 'section'
  const done = useRef(false)
  const finish = () => {
    if (done.current) return
    done.current = true
    // An area that was just drawn stays even if nobody has thought of a title yet.
    void engine?.finishNote(section && note.draft && !text.trim() ? tr('新分区') : text)
  }
  const place = () => {
    const el = box.current, view = engine?.noteView()
    if (!el || !view) return
    const px = section ? Math.max(12, Math.min(40, view.px)) : view.px
    const pad = section ? { x: Math.min(16, view.w * .06) + 2, y: 3 } : { x: INSET.x * px, y: INSET.y * px }
    el.style.fontSize = px + 'px'
    el.style.padding = `${pad.y}px ${section ? pad.x : 0}px ${pad.y}px ${pad.x}px`
    // The words are broken by the canvas, with a little room to spare here.
    el.style.width = Math.max(section ? 160 : px * 3, view.w + (section ? 0 : px)) + 'px'
    el.style.height = (section ? px * LINE + pad.y * 2 : Math.max(view.h, px * LINE + pad.y * 2)) + 'px'
    el.style.transform = `translate(${view.x}px, ${section ? view.y + view.band / 2 - (px * LINE) / 2 - pad.y : view.y}px)`
  }
  useLayoutEffect(() => {
    const el = box.current!
    place()
    el.focus({ preventScroll: true })
    el.select()
    return engine?.subscribePaint(place)
  }, [])
  // Unmounted by something else, such as another project: nothing is left to save it in.
  useEffect(() => () => { done.current = true }, [])
  return <textarea ref={box} className="note-field" data-section={section || undefined} value={text} rows={1} spellCheck={false} maxLength={section ? NOTE_LIMITS.title : NOTE_LIMITS.text}
    aria-label={tr(section ? '分区标题' : '画布文字')} placeholder={tr(section ? '分区标题' : '写点什么…')}
    onChange={e => { const value = section ? e.target.value.replace(/\n/g, ' ') : e.target.value; setText(value); engine?.typeNote(value); place() }}
    onPointerDown={e => e.stopPropagation()}
    onKeyDown={e => {
      e.stopPropagation()
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
      if (e.key === 'Escape' || (e.key === 'Enter' && (section || e.metaKey || e.ctrlKey))) { e.preventDefault(); finish() }
    }}
    onWheel={e => { if (e.ctrlKey || e.metaKey) engine?.wheelFromClient(e.nativeEvent) }}
    onBlur={finish} />
}

function Tools({ note }: Props) {
  const tr = useT()
  const busy = useUi(s => s.fileBusy || s.layoutEdit.busy)
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const place = () => {
      const el = bar.current, view = engine?.noteView()
      if (!el) return
      const out = !view || view.moving || view.x > view.width || view.y > view.height || view.x + view.w < 0 || view.y + view.h < 0
      el.style.visibility = out ? 'hidden' : 'visible'
      if (!view) return
      const w = el.offsetWidth, h = el.offsetHeight, above = view.y - h - 14
      const x = Math.max(8, Math.min(view.width - w - 8, view.x + (note.kind === 'section' ? 0 : view.w / 2 - w / 2)))
      const y = above >= 8 ? above : Math.min(view.height - h - 8, note.kind === 'section' ? Math.max(8, view.y + view.band + 8) : view.y + view.h + 12)
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    }
    place()
    return engine?.subscribePaint(place)
  }, [note])
  return <div ref={bar} className="note-tools hud" role="toolbar" aria-label={tr(note.kind === 'section' ? '分区' : '文字')}>
    <div role="group" aria-label={tr('颜色')}>
      {note.kind === 'text' && <button type="button" className="note-color" disabled={busy} aria-pressed={!note.color} title={tr('无底色')} aria-label={tr('无底色')} onClick={() => void engine?.changeNote({ color: null })}><Ban size={14} /></button>}
      {NOTE_COLORS.map(color => <button type="button" key={color} className="note-color" disabled={busy} aria-pressed={(note.color ?? (note.kind === 'section' ? 'gray' : '')) === color} title={tr(names[color])} aria-label={tr(names[color])}
        onClick={() => void engine?.changeNote({ color })}><i style={{ background: NOTE_DOTS[color] }} /></button>)}
    </div>
    <button type="button" disabled={busy} title={tr('缩小文字')} aria-label={tr('缩小文字')} onClick={() => void engine?.changeNote({ larger: false })}><AArrowDown size={16} /></button>
    <button type="button" disabled={busy} title={tr('放大文字')} aria-label={tr('放大文字')} onClick={() => void engine?.changeNote({ larger: true })}><AArrowUp size={16} /></button>
    <button type="button" disabled={busy} title={tr('修改文字')} aria-label={tr('修改文字')} onClick={() => engine?.editNote()}><PenLine size={15} /></button>
    <button type="button" disabled={busy} title={tr(note.kind === 'section' ? '删除分区，保留里面的文件' : '删除文字')} aria-label={tr(note.kind === 'section' ? '删除分区，保留里面的文件' : '删除文字')} onClick={() => void engine?.removeNote()}><Trash2 size={15} /></button>
  </div>
}
