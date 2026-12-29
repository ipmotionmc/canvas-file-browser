import { useT } from '../preferences/i18n'
import { firstFrame, referenceKey, useReferencePeek } from './ReferencePreview'
import { useLayoutEffect, useRef, useImperativeHandle, type Ref } from 'react'
import { Compartment, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder, WidgetType } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands'
import type { Entry } from '@core/types'
import { promptReferences, referenceName, type SeedRef } from '@core/seed'
import { directorySource } from '../sources/runtime'
import { toast } from '../ui/ops'

export interface PromptHandle {
  insert: (item: SeedRef, from?: number) => boolean
  dismiss: () => void
  /** Where a character sits on screen, for a menu that follows the text. */
  caret: (index: number) => { left: number; top: number; bottom: number } | null
}
interface Props {
  ref: Ref<PromptHandle>
  value: string
  refs: SeedRef[]
  images: Map<string, Entry>
  hint: string
  active?: string
  change: (value: string) => void
  preview: (path: string) => void
  cursor: (index: number) => void
  onKey: (event: KeyboardEvent) => boolean
}

const glyphs = {
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  video: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4M3 12h18"/>',
  audio: '<path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3"/>',
}

// Only replace the view of a range. Selection, clipboard and disk all use the
// same relative path. No media URLs or display numbers are serialized.
class Mention extends WidgetType {
  constructor(
    readonly path: string,
    readonly kind: SeedRef['kind'],
    readonly label: string,
    readonly url: string | undefined,
    readonly active: boolean,
    readonly open: (path: string) => void
  ) {
    super()
  }
  eq(other: Mention) {
    return (
      this.path === other.path &&
      this.label === other.label &&
      this.url === other.url &&
      this.active === other.active
    )
  }
  toDOM(view: EditorView) {
    const chip = document.createElement('span')
    chip.className = 'seed-token'
    chip.dataset.path = this.path
    chip.setAttribute('role', 'button')
    chip.setAttribute('aria-label', '预览引用 ' + this.path)
    chip.setAttribute('aria-pressed', String(this.active))
    const mark = document.createElement('i')
    mark.dataset.kind = this.kind
    const glyph = () => { mark.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${glyphs[this.kind]}</svg>` }
    if (this.url) {
      const media = document.createElement(this.kind === 'video' ? 'video' : 'img')
      media.draggable = false
      media.onerror = glyph
      if (media instanceof HTMLVideoElement) {
        media.muted = true
        media.preload = 'metadata'
        media.src = firstFrame(this.url)
      } else {
        media.alt = ''
        media.src = this.url
      }
      mark.append(media)
    } else glyph()
    chip.append(mark)
    const name = document.createElement('span')
    name.textContent = this.label
    chip.append(name)
    chip.onmousedown = (e) => e.preventDefault()
    chip.onclick = (e) => {
      e.preventDefault()
      view.dispatch({
        selection: {
          anchor: view.posAtDOM(
            chip.parentNode!,
            Array.prototype.indexOf.call(chip.parentNode!.childNodes, chip) + 1
          ),
        },
      })
      view.focus()
      this.open(this.path)
    }
    return chip
  }
}

const refreshTokens = StateEffect.define<null>()
const allowed = (n: number) => {
  if (n <= 12000) return true
  toast('提示词不能超过 12000 个字符')
  return false
}
export function PromptEditor(props: Props) {
  const tr = useT()
  const mount = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const latest = useRef(props)
  const hint = useRef(new Compartment())
  const { peek, unpeek, panel } = useReferencePeek(props.refs, props.images)
  useImperativeHandle(
    props.ref,
    () => ({
      dismiss: () => latest.current.cursor(-1),
      caret: (index) => editor.current?.coordsAtPos(Math.min(index, editor.current.state.doc.length)) ?? null,
      insert: (item, from) => {
        const view = editor.current
        if (!view) return false
        const sel = view.state.selection.main
        const start = from ?? sel.from
        const text = '@「' + item.path + '」'
        if (!allowed(view.state.doc.length + text.length - (sel.to - start))) return false
        view.dispatch({
          changes: { from: start, to: sel.to, insert: text },
          selection: { anchor: start + text.length },
          scrollIntoView: true,
          userEvent: 'input.complete',
          annotations: isolateHistory.of('full'),
        })
        view.focus()
        return true
      },
    }),
    []
  )
  useLayoutEffect(() => {
    const render = (state: EditorState) => {
      const { refs, images, active } = latest.current
      return Decoration.set(
        promptReferences(state.doc.toString(), refs).map((m) => {
          const r = refs[m.index],
            file = images.get(referenceKey(r))
          const url = file && r.kind !== 'audio' ? directorySource.contentUrl(file) : undefined
          const widget = new Mention(r.path, r.kind, referenceName(refs, m.index), url, r.path === active, (path) =>
            latest.current.preview(path)
          )
          return Decoration.replace({ widget }).range(m.start, m.end)
        })
      )
    }
    const tokens = StateField.define({
      create: render,
      update: (old, tr) =>
        tr.docChanged || tr.effects.some((e) => e.is(refreshTokens)) ? render(tr.state) : old,
      provide: (field) => [
        EditorView.decorations.from(field),
        EditorView.atomicRanges.of((view) => view.state.field(field)),
      ],
    })
    const view = new EditorView({
      parent: mount.current!,
      doc: latest.current.value,
      selection: { anchor: latest.current.value.length },
      extensions: [
        tokens,
        history(),
        EditorView.lineWrapping,
        hint.current.of(placeholder(latest.current.hint)),
        EditorView.contentAttributes.of({
          'aria-label': tr('提示词'),
          'aria-multiline': 'true',
          spellcheck: 'false',
        }),
        EditorState.transactionFilter.of((tr) => (!tr.docChanged || allowed(tr.newDoc.length) ? tr : [])),
        EditorView.domEventHandlers({
          keydown: (e) => !e.isComposing && latest.current.onKey(e),
          blur: () => {
            latest.current.cursor(-1)
          },
        }),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) latest.current.change(u.state.doc.toString())
          if (u.docChanged || u.selectionSet) {
            const sel = u.state.selection.main
            latest.current.cursor(sel.empty ? sel.head : -1)
          }
        }),
      ],
    })
    editor.current = view
    return () => {
      view.destroy()
      editor.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const prev = latest.current
    latest.current = props
    const view = editor.current!
    const effects: StateEffect<unknown>[] = []
    if (prev.hint !== props.hint) effects.push(hint.current.reconfigure(placeholder(props.hint)))
    if (prev.refs !== props.refs || prev.images !== props.images || prev.active !== props.active)
      effects.push(refreshTokens.of(null))
    if (view.state.doc.toString() !== props.value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: props.value },
        effects,
        annotations: Transaction.addToHistory.of(false),
      })
    } else if (effects.length) view.dispatch({ effects })
  })
  // A redrawn token never reports that the pointer left it.
  useLayoutEffect(unpeek, [props.value, props.refs])
  return <>
    <div ref={mount} className="seed-editor" onMouseDown={unpeek} onMouseLeave={unpeek} onMouseOver={(event) => {
      const chip = (event.target as Element).closest<HTMLElement>('.seed-token')
      if (chip) peek(chip.dataset.path!, chip)
      else unpeek()
    }} />
    {panel}
  </>
}
