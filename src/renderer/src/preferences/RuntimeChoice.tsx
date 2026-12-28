import { Download } from 'lucide-react'
import type { useRuntime } from '../agent/runtime'
import { useT } from './i18n'
import './welcome.css'

/**
 * The copy of a tool 唐伯虎 installs. With one of their own, people can download it, use it instead and go back.
 * Without, it is the one-click install, and once installed simply in use.
 */
export function RuntimeChoice({ runtime, name, hasOwn, blurb }: {
  runtime: ReturnType<typeof useRuntime>; name: string; hasOwn: boolean; blurb?: string
}) {
  const t = useT()
  const { status, busy } = runtime
  if (!status) return null
  const installed = status.state === 'installed'
  const inUse = installed && (status.preferred || !hasOwn)
  const fill = (text: string) => t(text).replace('{name}', name)
  const line = busy ? (status.state === 'unpacking' ? t('正在安装…') : t('正在下载') + ' ' + (status.progress ?? 0) + '%')
    : installed ? (!hasOwn ? t('正在使用') : status.preferred ? fill('正在使用，本机原有的 {name} 不受影响') : fill('已下载，当前使用本机的 {name}'))
    : status.state === 'failed' ? t('安装没有完成') + (status.error ? '：' + status.error : '')
    : hasOwn ? fill('唐伯虎测试过的版本，装在唐伯虎自己的目录，不影响本机的 {name}') : blurb ?? ''
  return (
    <div className="runtime-choice" data-preferred={inUse}>
      <div className="runtime-choice-text">
        <strong>{fill('唐伯虎提供的 {name}')} <small>{status.version}</small></strong>
        <div role="status">{line}</div>
      </div>
      {busy && <button disabled={status.state === 'unpacking'} onClick={runtime.cancel}>{t('取消')}</button>}
      {!busy && !installed && <button className="setup-install" onClick={runtime.install}>
        <Download /> {t(hasOwn ? '下载并使用' : '一键安装')}{runtime.megabytes ? ' · ' + runtime.megabytes + ' MB' : ''}
      </button>}
      {installed && hasOwn && <button className={status.preferred ? '' : 'setup-install'} onClick={() => runtime.use(!status.preferred)}>
        {status.preferred ? fill('改用本机 {name}') : t('使用这个')}
      </button>}
      {installed && <button className="runtime-remove" onClick={runtime.remove}>{t('删除')}</button>}
      {busy && <progress className="setup-progress" max={100} value={status.progress ?? 0} aria-label={t('正在下载')} />}
    </div>
  )
}
