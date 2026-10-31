import { useEffect, useRef, useState } from 'react'
import { EditorView, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, keymap } from '@codemirror/view'
import { EditorState, Compartment } from '@codemirror/state'
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching, LanguageDescription } from '@codemirror/language'
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { defaultKeymap } from '@codemirror/commands'
import { languages } from '@codemirror/language-data'
import { oneDark } from '@codemirror/theme-one-dark'
import { entryRevision, type Entry } from '@core/types'
import { engine, source } from '../App'
import { useUi } from './store'
import { loadFullText } from '../canvas/text'
import { Icon } from './Icon'
import { isCsv } from '@core/csvTable'
import { CsvView } from '../table/CsvView'

const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'
const LATCH_MS = 250

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: '#1b1f26' },
  '.cm-scroller': { fontFamily: '"IBM Plex Mono","SF Mono",Menlo,Consolas,monospace', lineHeight: '1.45' },
  '.cm-gutters': { backgroundColor: '#1e222a', border: 'none', color: '#4b5263' },
  '.cm-content': { paddingTop: '0.9em' },
  '.cm-panels': { backgroundColor: '#242a34' },
}, { dark: true })

/**
 * 聚焦阅读：在画布的代码格子上盖一个真正的只读编辑器，能选中、复制、⌘F 搜索。
 * 位置每帧跟着格子走；缩放时先隐藏（下面画布画的是同一段代码），停稳后按新字号重排再显示。
 */
export function CodeView() {
  const entry = useUi(s => s.codeFocus)
  const [raw, setRaw] = useState(false)
  useEffect(() => { setRaw(false) }, [entry?.path])
  if (!entry) return null
  return isCsv(entry.name) && !raw ? <CsvView key={entry.path} entry={entry} onRaw={() => setRaw(true)} /> : <View key={entryRevision(entry)} entry={entry} onTable={isCsv(entry.name) ? () => setRaw(false) : undefined} />
}

function View({ entry, onTable }: { entry: Entry; onTable?: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement)?.closest?.('.cm-editor')) {
        e.preventDefault(); engine?.closeReader()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])

  // 读全文、建编辑器
  useEffect(() => {
    let alive = true
    const lang = new Compartment()
    loadFullText(source.contentUrl(entry), entry.size).then(res => {
      if (!alive || !hostRef.current) return
      if (!res) { setNote('二进制文件，无法按文本阅读'); return }
      if (res.truncated) setNote('文件超过 8 MB，只载入了开头部分')
      const view = new EditorView({
        parent: hostRef.current,
        state: EditorState.create({
          doc: res.text,
          extensions: [
            lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), bracketMatching(),
            highlightSelectionMatches(), search({ top: true }),
            keymap.of([...searchKeymap, { key: 'Escape', run: () => { engine?.closeReader(); return true } }, ...defaultKeymap]),
            EditorState.readOnly.of(true),
            oneDark, theme, syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
            lang.of([]),
          ],
        }),
      })
      viewRef.current = view
      LanguageDescription.matchFilename(languages, entry.name)?.load().then(sup => {
        if (alive) view.dispatch({ effects: lang.reconfigure(sup) })
      }).catch(() => {})
      view.focus()
    }).catch(() => setNote('读取失败'))
    return () => { alive = false; viewRef.current?.destroy(); viewRef.current = null }
  }, [entry])

  // 跟随格子位置；字号变了先藏起来，稳定后再排版
  useEffect(() => {
    let raf = 0, appliedFs = 0, pendingSince = 0, restored = false
    const scrollToLine = (view: EditorView, line: number) => {
      const doc = view.state.doc
      const ln = doc.line(Math.min(doc.lines, Math.max(1, Math.floor(line) + 1)))
      view.dispatch({ effects: EditorView.scrollIntoView(ln.from, { y: 'start' }) })
    }
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const box = boxRef.current, view = viewRef.current, r = engine?.codeRect(entry.path)
      if (!box) return
      if (!r) { box.style.visibility = 'hidden'; return }
      box.style.transform = `translate(${r.x}px, ${r.y}px)`
      box.style.width = r.w + 'px'; box.style.height = r.h + 'px'
      if (!view) { box.style.visibility = 'hidden'; return }
      if (Math.abs(r.fs - appliedFs) > appliedFs * 0.01) {
        const t = performance.now()
        if (!pendingSince) pendingSince = t
        box.style.visibility = 'hidden'
        if (t - pendingSince > 120 || !appliedFs) {
          appliedFs = r.fs; pendingSince = 0
          view.dom.style.fontSize = r.fs + 'px'
          view.requestMeasure()
          requestAnimationFrame(() => { if (viewRef.current) scrollToLine(viewRef.current, engine?.getScroll(entry.path) ?? 0) })
        }
        return
      }
      pendingSince = 0
      if (!restored) { restored = true; scrollToLine(view, engine?.getScroll(entry.path) ?? 0) }
      box.style.visibility = 'visible'
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [entry])

  // 编辑器滚动 → 画布同一行；滚轮分流：捏合、⌘滚动、横向滑动交给画布；滚到头再滑也交给画布
  useEffect(() => {
    const box = boxRef.current!
    let latchUntil = 0
    const onScroll = () => {
      const view = viewRef.current
      if (!view || box.style.visibility === 'hidden') return
      const top = view.scrollDOM.scrollTop
      const blk = view.lineBlockAtHeight(top)
      const line = view.state.doc.lineAt(blk.from).number - 1
      engine?.setScroll(entry.path, line + Math.max(0, Math.min(1, (top - blk.top) / Math.max(1, blk.height))))
    }
    const onWheel = (e: WheelEvent) => {
      const view = viewRef.current
      const toCanvas = () => { e.preventDefault(); e.stopPropagation(); engine?.wheel(e, e.clientX, e.clientY) }
      if (!view || e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { toCanvas(); return }
      const sd = view.scrollDOM, t = performance.now()
      const atTop = sd.scrollTop <= 0, atBottom = sd.scrollTop + sd.clientHeight >= sd.scrollHeight - 1
      if (t > latchUntil && ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom))) { toCanvas(); return }
      latchUntil = t + LATCH_MS
    }
    box.addEventListener('wheel', onWheel, { passive: false, capture: true })
    box.addEventListener('scroll', onScroll, { capture: true })
    return () => { box.removeEventListener('wheel', onWheel, { capture: true }); box.removeEventListener('scroll', onScroll, { capture: true }) }
  }, [entry])

  return (
    <>
    <div className="reader-tools"><span title={entry.path}>{entry.name}</span>{onTable && <button onClick={onTable}>表格视图</button>}<button onClick={() => engine?.closeReader()}><Icon name="back" size={14} />返回画布 <kbd>Esc</kbd></button></div>
    <div className="codeview" ref={boxRef} style={{ visibility: 'hidden' }}>
      <div className="cv-host" ref={hostRef} />
      <div className="cv-hint">{note ? note + ' · ' : ''}{MOD}F 搜索 · Esc 返回画布</div>
    </div>
    {note && <div className="reader-note" role="status">{note}</div>}
    </>
  )
}
