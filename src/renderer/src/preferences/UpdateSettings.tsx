import { useEffect, useState } from 'react'
import { CHECK_INTERVAL_MINUTES, type UpdateAction, type UpdateState } from '@core/updates'
import { PRODUCT_NAME } from '@core/brand'
import { useT } from './i18n'
import { UpdateProgress } from './UpdateProgress'
import { bundledChangelog, Changelog } from './Changelog'

const label: Record<UpdateState['phase'], string> = {
  idle: '', development: '开发版不接收自动更新', current: '已是最新版本', checking: '正在检查更新…',
  downloading: '正在下载', ready: '下次打开时更新至', installing: '正在重启更新…', full: '新版本需要完整安装包',
  failed: '更新未完成，请稍后重试', rollback: '已回退到上个可用版本',
}

export function UpdateSettings() {
  const t = useT()
  const [state, setState] = useState<UpdateState>()
  const [error, setError] = useState(false)
  const api = window.desktop.updates
  useEffect(() => {
    let active = true
    const unsubscribe = api.listen(setState)
    api.action().then(s => { if (active) setState(s) }).catch(() => setError(true))
    return () => { active = false; unsubscribe() }
  }, [api])
  const act = (action: UpdateAction) => {
    setError(false)
    api.action(action).then(setState).catch(() => setError(true))
  }
  const { phase, next, checkedAt } = state ?? {}
  const installer = phase === 'full' || (phase === 'rollback' && next)
  const action = phase === 'ready' ? 'restart' : installer ? 'installer' : 'check'
  return (
    <>
      <div className="pref-row update-summary">
        <img width="58" height="58" alt="" src={new URL('../../../brand/app-icon.png', import.meta.url).href} />
        <div>
          <strong>{t(PRODUCT_NAME)}{phase !== 'development' && <small>{state?.version}</small>}</strong>
          <p role="status">
            {error ? t('更新未完成，请稍后重试') : phase && t(label[phase])}
            {!error && (phase === 'ready' || phase === 'downloading') && ' ' + next}
            {!error && phase === 'current' && checkedAt && ' · ' + t('上次检查') + ' ' +
              new Date(checkedAt).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })}
          </p>
        </div>
        {phase !== 'development' && (
          <button disabled={phase === 'checking' || phase === 'downloading' || phase === 'installing'} onClick={() => act(action)}>
            {t(action === 'restart' ? '重启更新' : installer ? '下载安装包' : '检查更新')}
          </button>
        )}
      </div>
      {state && phase === 'downloading' && <UpdateProgress state={state} />}
      {state && phase !== 'development' && <>
        <label className="pref-row update-toggle">
          <span>
            {t('自动检查更新')}
            <span className="update-detail">{t('启动后及每 {n} 分钟检查一次。新版本在后台下载，下次打开时生效。')
              .replace('{n}', String(CHECK_INTERVAL_MINUTES))}</span>
          </span>
          <input type="checkbox" role="switch" checked={state.automatic}
            onChange={e => act(e.target.checked ? 'enable' : 'disable')} />
        </label>
      </>}
      {bundledChangelog.length > 0 && <>
        <h3 className="changelog-title">{t('更新日志')}</h3>
        <Changelog entries={bundledChangelog} current={state?.version ?? bundledChangelog[0].version} headings />
      </>}
    </>
  )
}
