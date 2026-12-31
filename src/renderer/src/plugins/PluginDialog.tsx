import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { dialogSize, type DialogOptions, type DialogState } from '@core/pluginDialog'
import { useBack } from '../mobile/nav'
import { useT } from '../preferences/i18n'
import { host, native } from '../sources/runtime'
import './pluginDialog.css'

/** What the user does with it. Whether it closes is up to the plugin that opened it, which knows of unsaved changes. */
export type DialogEvent = (what: 'load' | 'close' | 'action' | 'fill', value?: string | boolean) => void
export interface PluginDialog { set(state: DialogState): void; close(): void }

/** Going back on a phone. It counts again when the dialog stays, because there was something to save. */
function Back({ go }: { go: () => void }) { useBack(true, go, true); return null }

function Dialog({ frame, options, state, tell }: { frame: HTMLIFrameElement; options: DialogOptions; state: DialogState; tell: DialogEvent }) {
  const tr = useT(), dialog = useRef<HTMLDialogElement>(null), place = useRef<HTMLDivElement>(null)
  const [filled, fill] = useState(!!options.filled), [size, measure] = useState(() => dialogSize(options, innerWidth, innerHeight)), [backs, again] = useState(0)
  const title = state.title || options.title
  // Before the page is there, so it knows from the start how large it is.
  useLayoutEffect(() => { dialog.current!.showModal(); place.current!.append(frame) }, [])
  useEffect(() => {
    const resize = () => measure(dialogSize(options, innerWidth, innerHeight))
    addEventListener('resize', resize)
    return () => removeEventListener('resize', resize)
  }, [])
  return <dialog ref={dialog} className="wb-dialog plugin-dialog" aria-label={title} data-filled={filled || undefined} data-mac={native && host.platform === 'darwin' || undefined} style={{ '--w': size.width + 'px', '--h': size.height + 'px' } as React.CSSProperties}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); tell('close') } }} onCancel={(e) => { e.preventDefault(); tell('close') }}
    // The browser may close it by itself. Only the plugin says when it is over.
    onClose={(e) => { if (e.target === e.currentTarget && e.currentTarget.isConnected) { e.currentTarget.showModal(); tell('close') } }}
    onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); tell('close') } }}>
    <Back key={backs} go={() => { again((n) => n + 1); tell('close') }} />
    <header>
      <h3 title={title}>{title}</h3>
      {state.status && <span className="plugin-dialog-status" data-tone={state.tone} role="status">{state.status}</span>}
      <div>
        {state.actions?.map((a) => <button key={a.id} type="button" className="plugin-dialog-action" data-id={a.id} data-primary={a.primary || undefined} disabled={a.disabled} onClick={() => tell('action', a.id)}>{a.label}</button>)}
        <button type="button" className="plugin-dialog-fill" title={tr(filled ? '还原' : '铺满窗口')} aria-label={tr(filled ? '还原' : '铺满窗口')} onClick={() => { fill(!filled); tell('fill', !filled); frame.focus() }}>{filled ? <Minimize2 /> : <Maximize2 />}</button>
        <button type="button" className="plugin-dialog-close" title={tr('关闭')} aria-label={tr('关闭')} onClick={() => tell('close')}><X /></button>
      </div>
    </header>
    <div className="plugin-dialog-page" ref={place} />
  </dialog>
}

/** Shows a page of an extension over the whole window, for the plugin whose point it belongs to. */
export function pluginDialog(frame: HTMLIFrameElement, options: DialogOptions, tell: DialogEvent): PluginDialog {
  const previous = document.activeElement, container = document.createElement('div')
  // Inside the workbench, where its colours apply.
  ;(document.querySelector('.wb') ?? document.body).append(container)
  const root = createRoot(container), draw = (state: DialogState) => root.render(<Dialog frame={frame} options={options} state={state} tell={tell} />)
  frame.addEventListener('load', () => { frame.focus(); tell('load') })
  draw({})
  return {
    set: (state) => { if (container.isConnected) draw(state) },
    close() {
      if (!container.isConnected) return
      container.remove()
      setTimeout(() => root.unmount())
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    },
  }
}
