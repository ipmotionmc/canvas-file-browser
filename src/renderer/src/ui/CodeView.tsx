import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { desktop, host, native } from '../sources/runtime'
import { isPage } from '@core/works'
import { share } from '../works/share'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { Compartment } from '@codemirror/state'
import { readOnlyEditor, tabTheme } from './readOnlyEditor'
import { oneDark } from '@codemirror/theme-one-dark'
import { entryRevision, type Entry } from '@core/types'
import { engine, source } from '../App'
import { useUi } from './store'
import { hasCanvas } from '../projects/store'
import { loadFullText } from '../canvas/text'
import { Icon } from './Icon'
import { isCsv } from '@core/csvTable'
const CsvView = lazy(() => import('../table/CsvView').then(m => ({ default: m.CsvView })))

const MOD = host.platform === 'darwin' ? '⌘' : 'Ctrl+'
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
export function CodeView({tab}: {tab?: Entry}) {
  const focus = useUi(s => s.codeFocus)
  const entry = tab ?? focus
  const [raw, setRaw] = useState(false)
  useEffect(() => { setRaw(false) }, [entry?.path])
  if (!entry) return null
  // Where plugins run, the table is one of them. This copy serves the hosted workspace, which has none yet.
  const table = isCsv(entry.name) && !desktop
  return table && !raw ? <Suspense fallback={null}><CsvView tab={!!tab} key={entry.path} entry={entry} onRaw={() => setRaw(true)} /></Suspense> : <View tab={!!tab} key={entryRevision(entry)} entry={entry} onTable={table ? () => setRaw(false) : undefined} />
}

function View({ entry, tab, onTable }: { entry: Entry; tab: boolean; onTable?: () => void }) {
  const tr = useT()
  const boxRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const align = useRef<(() => void) | null>(null)
  const dark = usePreferences(s => s.dark)
  const [colors] = useState(() => new Compartment())
  useEffect(() => {
    if (tab) viewRef.current?.dispatch({ effects: colors.reconfigure(dark ? oneDark : []) })
  }, [dark, colors, tab])
  const [note, setNote] = useState('')

  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea')) return
      if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement)?.closest?.('.cm-editor')) {
        e.preventDefault(); tab ? useUi.getState().set({preview:null}) : engine?.closeReader()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])

  // 读全文、建编辑器
  useEffect(() => {
    let alive = true
    loadFullText(source.contentUrl(entry), entry.size).then(res => {
      if (!alive || !hostRef.current) return
      if (!res) { setNote(tr('二进制文件，无法按文本阅读')); return }
      if (res.truncated) setNote(tr('文件超过 8 MB，只载入了开头部分'))
      const view = readOnlyEditor(hostRef.current, entry.name, res.text,
        () => { tab ? useUi.getState().set({preview:null}) : engine?.closeReader() },
        tab ? [colors.of(usePreferences.getState().dark ? oneDark : []), tabTheme] : [oneDark, theme])
      viewRef.current = view
      align.current?.()
      if (!document.activeElement?.closest('input,textarea')) view.focus()
    }).catch(() => setNote(tr('读取失败')))
    return () => { alive = false; viewRef.current?.destroy(); viewRef.current = null }
  }, [entry])

  // 跟随格子位置；字号变了先藏起来，稳定后再排版
  useEffect(() => {
    if (tab) return
    let raf = 0, timer = 0, appliedFs = 0, pendingSince = 0, restored = false
    const scrollToLine = (view: EditorView, line: number) => {
      const doc = view.state.doc
      const ln = doc.line(Math.min(doc.lines, Math.max(1, Math.floor(line) + 1)))
      view.dispatch({ effects: EditorView.scrollIntoView(ln.from, { y: 'start' }) })
    }
    const tick = () => {
      window.clearTimeout(timer)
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
        if (t - pendingSince >= 120 || !appliedFs) {
          appliedFs = r.fs; pendingSince = 0
          view.dom.style.fontSize = r.fs + 'px'
          view.requestMeasure()
          cancelAnimationFrame(raf)
          raf = requestAnimationFrame(() => {
            if (viewRef.current !== view) return
            scrollToLine(view, engine?.getScroll(entry.path) ?? 0)
            restored = true
            tick()
          })
        } else timer = window.setTimeout(tick, Math.ceil(120 - (t - pendingSince)))
        return
      }
      pendingSince = 0
      if (!restored) { restored = true; scrollToLine(view, engine?.getScroll(entry.path) ?? 0) }
      box.style.visibility = 'visible'
    }
    align.current = tick
    const unsubscribe = engine?.subscribePaint(tick)
    tick()
    return () => {
      align.current = null
      unsubscribe?.()
      window.clearTimeout(timer)
      cancelAnimationFrame(raf)
    }
  }, [entry, tab])

  // 编辑器滚动 → 画布同一行；滚轮分流：捏合、⌘滚动、横向滑动交给画布；滚到头再滑也交给画布
  useEffect(() => {
    if (tab) return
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
      const toCanvas = () => { e.preventDefault(); e.stopPropagation(); engine?.wheelFromClient(e) }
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
    <div className="reader-tools"><span title={entry.path}>{entry.name}</span>{native && isPage(entry) && <button title={tr('发布成链接，别人用浏览器就能打开')} onClick={() => void share(entry)}>{tr('分享')}</button>}{onTable && <button onClick={onTable}>{tr('表格视图')}</button>}<button onClick={() => tab ? useUi.getState().set({preview:null}) : engine?.closeReader()}><Icon name="back" size={14} />{tr(!hasCanvas(useUi.getState().root?.path) ? '返回' : tab ? '返回目录' : '返回画布')} <kbd>Esc</kbd></button></div>
    <div className="codeview" ref={boxRef} style={{ visibility: tab ? 'visible' : 'hidden' }}>
      <div className="cv-host" ref={hostRef} />
      <div className="cv-hint">{note ? note + ' · ' : ''}{MOD}F 搜索 · Esc {hasCanvas(useUi.getState().root?.path) ? '返回画布' : '返回'}</div>
    </div>
    {note && <div className="reader-note" role="status">{note}</div>}
    </>
  )
}
