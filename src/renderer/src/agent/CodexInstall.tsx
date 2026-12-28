import { Download, RotateCw } from 'lucide-react'
import { useT } from '../preferences/i18n'
import { useRuntime } from './runtime'

/** Under the composer when there is no Codex: install it here instead of being sent to a terminal. */
export function CodexInstall({ detecting, detect, fallback }: { detecting: boolean; detect: () => void; fallback: React.ReactNode }) {
  const tr = useT()
  const runtime = useRuntime('codex', detect)
  const { status, busy } = runtime
  if (!runtime.available || !status) return <>{fallback}</>
  const message = busy ? (status.state === 'unpacking' ? tr('正在安装…') : tr('正在下载 Codex') + ' ' + (status.progress ?? 0) + '%')
    : status.state === 'failed' ? tr('安装没有完成') + (status.error ? '：' + status.error : '')
    : tr('这台电脑还没有 Codex。一键安装后即可对话，登录唐伯虎账号可用账号额度。')
  return (
    <div className="agent-install-state codex-install" data-state={status.state}>
      <span role="status">{message}</span>
      {busy ? <button disabled={status.state === 'unpacking'} onClick={runtime.cancel}>{tr('取消')}</button> : <>
        <button className="codex-install-go" onClick={runtime.install}><Download size={12} /> {tr('一键安装')}{runtime.megabytes ? ' · ' + runtime.megabytes + ' MB' : ''}</button>
        <button className="codex-install-detect" disabled={detecting} onClick={detect} aria-label={tr('重新检测')} title={detecting ? tr('检测中…') : tr('重新检测')}>
          <RotateCw size={13} className={detecting ? 'setup-spin' : undefined} />
        </button>
      </>}
      {busy && <progress max={100} value={status.progress ?? 0} aria-label={tr('正在下载 Codex')} />}
    </div>
  )
}
