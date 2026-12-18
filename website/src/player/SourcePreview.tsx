import { useEffect, useRef, useState } from 'react'
import { FileCode2, Search } from 'lucide-react'
import { openSearchPanel } from '@codemirror/search'
import { EditorView } from '@codemirror/view'
import { Compartment } from '@codemirror/state'
import { readOnlyEditor, tabTheme } from '../../../src/renderer/src/ui/readOnlyEditor'
import { nodePath, type ReplayState } from '@core/operations'
import { fileTypeOf } from '@core/types'

function sourceFiles(state: ReplayState) {
  return Object.values(state.nodes)
    .filter((n) => !n.deleted && n.kind === 'file' && fileTypeOf(n.name) === 'code')
    .sort((a, b) => a.name.localeCompare(b.name))
}

export default function SourcePreview({
  state,
  id,
  text,
  onPick,
  onClose,
}: {
  state: ReplayState
  id: string
  text: string
  onPick: (id: string) => void
  onClose: () => void
}) {
  const parent = useRef<HTMLDivElement>(null)
  const activeTab = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [id])
  const view = useRef<EditorView | null>(null)
  const close = useRef(onClose)
  close.current = onClose
  const current = state.nodes[id]
  const files = sourceFiles(state)
  const [wrap, setWrap] = useState(true)
  const [wrapping] = useState(() => new Compartment())
  useEffect(() => {
    const editor = readOnlyEditor(parent.current!, current.name, text, () => close.current(), [
      tabTheme,
      wrapping.of([]),
    ])
    view.current = editor
    return () => {
      editor.destroy()
      view.current = null
    }
  }, [current.name, text, wrapping])
  useEffect(() => {
    view.current?.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
  }, [current.name, text, wrap, wrapping])
  return (
    <div className="replay-code" data-wrap={wrap}>
      <div className="source-nav">
        <nav aria-label="当前代码文件">
          {files.map((f) => (
            <button
              key={f.id}
              title={nodePath(state, f.id)}
              aria-current={f.id === id}
              onClick={() => onPick(f.id)}
              ref={f.id === id ? activeTab : undefined}
            >
              <FileCode2 size={14} />
              {f.name}
            </button>
          ))}
        </nav>
        <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          换行
        </button>
        <button
          className="icon-button"
          aria-label="查找代码"
          title="查找代码"
          onClick={() => {
            if (view.current) openSearchPanel(view.current)
          }}
        >
          <Search size={15} />
        </button>
      </div>
      <div className="source-doc" ref={parent} />
    </div>
  )
}
