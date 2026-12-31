import { useEffect } from 'react'
import { ArrowDownToLine, LoaderCircle, RotateCw } from 'lucide-react'
import { create } from 'zustand'
import { downloadAmounts, type Download, type UpdateState } from '@core/updates'
import { useT } from './i18n'

/** One copy of the update's state for the window, the sidebar and the settings. `open` shows its dialog. */
export const useUpdate = create<{ state?: UpdateState; open: boolean }>(() => ({ open: false }))

/**
 * How far, how much, how fast and how long. The same line wherever a download is shown.
 * @param note what is happening while there is no speed to tell
 */
export function UpdateProgress({ state, note = '正在连接…' }: { state: Partial<Download>; note?: string }) {
  const t = useT()
  const { size, speed, seconds } = downloadAmounts(state)
  const left = seconds === undefined ? '' : seconds < 60 ? t('约 {n} 秒').replace('{n}', String(seconds))
    : t('约 {n} 分钟').replace('{n}', String(Math.ceil(seconds / 60)))
  return <div className="update-progress">
    <progress aria-label={t('正在下载')} max={100} value={state.progress ?? 0} />
    <div>
      <span><b>{state.progress ?? 0}%</b>{size}</span>
      <span>{[speed || t(note), left].filter(Boolean).join(' · ')}</span>
    </div>
  </div>
}

/** In the sidebar while a new version downloads, and until it is installed. */
export function UpdateEntry() {
  const t = useT()
  const state = useUpdate(s => s.state)
  useEffect(() => {
    const api = window.desktop.updates
    const off = api.listen(next => useUpdate.setState({ state: next }))
    return off
  }, [])
  if (!state?.next || !['downloading', 'ready', 'installing'].includes(state.phase)) return null
  const { phase, next, progress = 0 } = state, downloading = phase === 'downloading'
  const { speed } = downloadAmounts(state)
  return <button type="button" className="update-entry" data-phase={phase} disabled={phase === 'installing'}
    onClick={() => useUpdate.setState({ open: true })}>
    {downloading ? <ArrowDownToLine /> : phase === 'installing' ? <LoaderCircle className="spin" /> : <RotateCw />}
    <span>
      {t(downloading ? '正在下载 {version}' : phase === 'installing' ? '正在重启更新…' : '更新到 {version}').replace('{version}', next)}
      {downloading && <small><span>{progress}%</span><span>{speed || t('正在连接…')}</span></small>}
    </span>
    {downloading && <i style={{ width: progress + '%' }} />}
  </button>
}
