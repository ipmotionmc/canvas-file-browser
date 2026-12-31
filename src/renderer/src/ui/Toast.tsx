import { useT } from '../preferences/i18n'
import { Sparkles, X } from 'lucide-react'
import { referenceEntry } from '../agent/actions'
import { desktop, host } from '../sources/runtime'
import { useEffect, useRef } from 'react'
import { undoAgent } from './ops'
import { useUi } from './store'
import { engine } from '../App'
import { useAgent } from '../agent/store'
import { isMobile } from '../mobile/nav'
import { leaveLists } from '../mobile/pages'

const MOD = host.platform === 'darwin' ? '⌘' : 'Ctrl+'

/** 操作提示保留 8 秒，普通消息保留 5 秒。 */
export function Toast({ onUndo }: { onUndo: () => void }) {
  const tr = useT()
  const toast = useUi(s => s.toast)
  const selected = useUi(s => s.selected)
  const renaming = useUi(s => !!s.renaming)
  const set = useUi(s => s.set)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => { if (useUi.getState().toast?.id === toast.id) set({ toast: null }) }, toast.goto || toast.action || toast.undo || toast.batches ? 8000 : 5000)
    return () => clearTimeout(t)
  }, [toast, set])
  const box = useRef<HTMLDivElement>(null)
  // A page of a plugin can be over the window, and what is said then has to be above it.
  useEffect(() => { if (toast && document.querySelector('.plugin-dialog[open]')) { box.current!.popover = 'manual'; box.current!.showPopover() } }, [toast])
  if (!toast) return null
  return (
    <div ref={box} className={'toast ' + (toast.kind ?? '')} role="status" key={toast.id}>
      <span title={toast.text}>{toast.text}</span>
      {desktop && selected?.kind === 'dir' && selected.path === toast.goto && !renaming &&
        <button className="toast-agent" type="button" title="将文件夹引用到对话" onClick={() => referenceEntry(selected)}>
          <Sparkles size={13} />{tr('交给 Agent')}</button>}
      {toast.action && <button type="button" onClick={() => { set({ toast: null }); toast.action!.run() }}>{toast.action.label}</button>}
      {toast.goto && <button type="button" onClick={() => { leaveLists(); if (isMobile()) useAgent.getState().setView('split'); void engine?.showPath(toast.goto!); set({ toast: null }) }}>查看</button>}
      {toast.undo && !renaming && <button type="button" onClick={onUndo}>撤销 <kbd>{MOD}Z</kbd></button>}
      {toast.batches && <button type="button" onClick={() => void undoAgent(toast.batches!, toast.folders)}>{tr('撤销')}</button>}
      <button type="button" aria-label="关闭提示" onClick={() => set({ toast: null })}><X size={13}/></button>
    </div>
  )
}
