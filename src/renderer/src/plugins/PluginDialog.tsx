import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { dialogSize, type DialogOptions, type DialogState, type TextOptions } from '@core/pluginDialog'
import { useBack } from '../mobile/nav'
import { useT } from '../preferences/i18n'
import { host, native } from '../sources/runtime'
import { confirmed } from '../ui/confirm'
import './pluginDialog.css'

/** What the user does with it. Whether it closes is up to the plugin that opened it, which knows of unsaved changes. */
export type DialogEvent = (what: 'load' | 'close' | 'action' | 'fill', value?: string | boolean) => void
export interface PluginDialog { set(state: DialogState): void; close(): void }

/** Going back on a phone. It counts again when the dialog stays, because there was something to save. */
function Back({ go }: { go: () => void }) { useBack(true, go, true); return null }

/** The row with the title and the buttons, the size and every way to close. `focus` gives the keyboard to what is in it. */
function Shell({ options, state, tell, focus, children }: { options: Omit<DialogOptions, 'query'>; state: DialogState; tell: DialogEvent; focus: () => void; children: ReactNode }) {
  const tr = useT(), dialog = useRef<HTMLDialogElement>(null)
  const [filled, fill] = useState(!!options.filled), [size, measure] = useState(() => dialogSize(options, innerWidth, innerHeight)), [backs, again] = useState(0)
  const title = state.title || options.title
  // Before what is in it, so that knows from the start how large it is.
  useLayoutEffect(() => { dialog.current!.showModal(); focus() }, [])
  useEffect(() => {
    const resize = () => measure(dialogSize(options, innerWidth, innerHeight))
    addEventListener('resize', resize)
    return () => removeEventListener('resize', resize)
  }, [])
  return <dialog ref={dialog} className="wb-dialog plugin-dialog" aria-label={title} data-filled={filled || undefined} data-mac={native && host.platform === 'darwin' || undefined} style={{ '--w': size.width + 'px', '--h': size.height + 'px' } as CSSProperties}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); tell('close') } }} onCancel={(e) => { e.preventDefault(); tell('close') }}
    // The browser may close it by itself. Only the plugin says when it is over.
    onClose={(e) => { if (e.target === e.currentTarget && e.currentTarget.isConnected) { e.currentTarget.showModal(); tell('close') } }}
    onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); tell('close') } }}>
    <Back key={backs} go={() => { again((n) => n + 1); tell('close') }} />
    <header>
      <h3 title={title}>{title}</h3>
      {state.status && <span className="plugin-dialog-status" data-tone={state.tone} role="status">{state.status}</span>}
      <div>
        {state.actions?.map((a) => <button key={a.id} type="button" className="plugin-dialog-action" data-id={a.id} data-primary={a.primary || undefined} disabled={a.disabled} onClick={() => tell('action', a.id)}>{a.label}</button>)}
        <button type="button" className="plugin-dialog-fill" title={tr(filled ? '还原' : '铺满窗口')} aria-label={tr(filled ? '还原' : '铺满窗口')} onClick={() => { fill(!filled); tell('fill', !filled); focus() }}>{filled ? <Minimize2 /> : <Maximize2 />}</button>
        <button type="button" className="plugin-dialog-close" title={tr('关闭')} aria-label={tr('关闭')} onClick={() => tell('close')}><X /></button>
      </div>
    </header>
    {children}
  </dialog>
}

function Dialog({ frame, options, state, tell }: { frame: HTMLIFrameElement; options: DialogOptions; state: DialogState; tell: DialogEvent }) {
  const place = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { place.current!.append(frame) }, [])
  return <Shell options={options} state={state} tell={tell} focus={() => frame.focus()}><div className="plugin-dialog-page" ref={place} /></Shell>
}

/** Whether the last text was edited over the whole window. The next one opens the same way. */
let large = false
/** A text of the plugin, in the same dialog. All of it happens here, so the plugin only gets what was saved. */
function TextDialog({ text, note, readonly, done, ...options }: TextOptions & { done: (text: string | null) => void }) {
  const tr = useT(), [now, write] = useState(text), area = useRef<HTMLTextAreaElement>(null), asking = useRef(false), changed = now !== text
  const close = async () => {
    if (asking.current) return
    if (changed) {
      asking.current = true
      const leave = await confirmed({ title: tr('有未保存的更改'), detail: tr('确定放弃这些更改吗？'), action: tr('放弃更改'), stay: tr('继续编辑') })
      asking.current = false
      if (!leave) return
    }
    done(null)
  }
  const state: DialogState = {
    ...(changed ? { status: '● ' + tr('未保存'), tone: 'warn' } : note ? { status: note } : readonly ? { status: tr('只读') } : {}),
    actions: readonly ? [] : [{ id: 'save', label: tr('保存'), primary: true, disabled: !changed }, { id: 'cancel', label: tr('取消') }],
  }
  return <Shell options={{ ...options, filled: large }} state={state} focus={() => area.current?.focus()} tell={(what, value) => {
    if (what === 'fill') large = !!value
    else if (what === 'action' && value === 'save') done(now)
    else if (what === 'close' || what === 'action') void close()
  }}>
    <textarea ref={area} className="plugin-dialog-text" aria-label={options.title} value={now} readOnly={readonly} spellCheck={false} onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (changed) done(now) } }} />
  </Shell>
}

/** Puts something over the window, and the keyboard back where it was once that is gone. */
function layer() {
  const previous = document.activeElement, container = document.createElement('div')
  // Inside the workbench, where its colours apply.
  ;(document.querySelector('.wb') ?? document.body).append(container)
  const root = createRoot(container)
  return {
    draw: (node: ReactNode) => { if (container.isConnected) root.render(node) },
    close() {
      if (!container.isConnected) return
      container.remove()
      setTimeout(() => root.unmount())
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    },
  }
}
/** Shows a page of an extension over the whole window, for the plugin whose point it belongs to. */
export function pluginDialog(frame: HTMLIFrameElement, options: DialogOptions, tell: DialogEvent): PluginDialog {
  const over = layer(), draw = (state: DialogState) => over.draw(<Dialog frame={frame} options={options} state={state} tell={tell} />)
  frame.addEventListener('load', () => { frame.focus(); tell('load') })
  draw({})
  return { set: draw, close: over.close }
}
/** Lets the user edit a text there. Null when they thought better of it, or when it was closed from outside. */
export function textDialog(options: TextOptions): { text: Promise<string | null>; close(): void } {
  const over = layer()
  let end = (_: string | null) => {}
  const text = new Promise<string | null>((resolve) => { end = (value) => { over.close(); resolve(value) } })
  over.draw(<TextDialog {...options} done={end} />)
  return { text, close: () => end(null) }
}
