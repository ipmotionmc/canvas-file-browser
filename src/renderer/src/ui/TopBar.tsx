import { Fragment, useEffect, useState } from 'react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { useUi } from './store'
import { PathBar } from './PathBar'
import { toast } from './ops'

const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'

export function TopBar({ onPick, onRoot }: { onPick: () => void; onRoot: (r: Entry) => void }) {
  const crumbs = useUi(s => s.crumbs)
  const root = useUi(s => s.root)
  const editing = useUi(s => s.pathEditing)
  const mode = useUi(s => s.pathMode)
  const preview = useUi(s => s.preview)
  const set = useUi(s => s.set)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async () => {
    if (!engine || refreshing) return
    setRefreshing(true)
    try { if (await engine.refreshLoaded()) toast('已刷新文件，保留当前视野。', { kind: 'ok' }) }
    finally { setRefreshing(false) }
  }

  const currentPath = () => {
    const p = [...crumbs].reverse().find(c => c.path)?.path ?? root?.path ?? ''
    return p && !p.endsWith('/') ? p + '/' : p
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l' && !useUi.getState().preview) {
        e.preventDefault(); if (useUi.getState().root) set({ pathEditing: currentPath(), pathMode: 'go' })
      }
    }
    // 在画布上直接粘贴一个路径，也打开输入框
    const onPaste = (e: ClipboardEvent) => {
      if (useUi.getState().pathEditing !== null || useUi.getState().preview) return
      if ((e.target as HTMLElement)?.closest?.('input,textarea')) return
      const t = e.clipboardData?.getData('text')?.trim()
      if (!useUi.getState().root) return   // 空状态页有自己的输入框
      if (t && /^(\/|~|file:\/\/|[A-Za-z]:\\)/.test(t) && !t.includes('\n')) { e.preventDefault(); set({ pathEditing: t, pathMode: 'go' }) }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste) }
  })

  return (
    <header id="topbar" className={window.desktop.platform === 'darwin' ? 'mac' : ''}>
      {editing !== null && !preview && root ? (
        <PathBar initial={editing} mode={mode} onClose={() => set({ pathEditing: null })} onRoot={onRoot}
          onBrowse={mode === 'root' ? () => { set({ pathEditing: null }); onPick() } : undefined} />
      ) : (
        <>
          <nav id="crumbs" aria-label="当前位置">
            {root && crumbs.map((c, i) => (
              <Fragment key={c.id}>
                {i > 0 && <span className="sep">/</span>}
                <button type="button" title={c.name} data-crumb-id={c.id} className={i === crumbs.length - 1 ? 'current' : ''} onClick={() => engine?.flyToId(c.id)}>
                  {c.name}
                </button>
              </Fragment>
            ))}
          </nav>
          {root && (
            <button type="button" className="ghost path-btn" onClick={() => set({ pathEditing: currentPath(), pathMode: 'go' })} title={`输入路径跳转（${MOD}L）`}>
              输入路径 <kbd>{MOD}L</kbd>
            </button>
          )}
        </>
      )}
      {root && (
        <button type="button" className="ghost refresh-btn" disabled={refreshing} aria-label="刷新文件"
          title="自动同步外部修改；点击可手动刷新已浏览目录" onClick={() => void refresh()}>
          {refreshing ? '刷新中…' : '↻ 刷新'}
        </button>
      )}
      {root && (
        <button type="button" className="ghost" title={root.path}
          onClick={() => set({ pathEditing: root.path.endsWith('/') ? root.path : root.path + '/', pathMode: 'root' })}>换文件夹…</button>
      )}
    </header>
  )
}
