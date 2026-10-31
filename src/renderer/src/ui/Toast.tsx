import { useEffect } from 'react'
import { useUi } from './store'
import { engine } from '../App'

const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'

/** 底部提示条，5 秒后消失；带撤销按钮 */
export function Toast({ onUndo }: { onUndo: () => void }) {
  const toast = useUi(s => s.toast)
  const set = useUi(s => s.set)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => { if (useUi.getState().toast?.id === toast.id) set({ toast: null }) }, toast.goto || toast.undo ? 8000 : 5000)
    return () => clearTimeout(t)
  }, [toast, set])
  if (!toast) return null
  return (
    <div className={'toast ' + (toast.kind ?? '')} role="status" key={toast.id}>
      <span>{toast.text}</span>
      {toast.goto && <button type="button" onClick={() => { void engine?.showPath(toast.goto!); set({ toast: null }) }}>查看</button>}
      {toast.undo && <button type="button" onClick={onUndo}>撤销 <kbd>{MOD}Z</kbd></button>}
    </div>
  )
}
