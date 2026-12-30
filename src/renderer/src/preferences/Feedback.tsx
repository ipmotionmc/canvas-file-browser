import { useEffect, useState } from 'react'
import type { LogState } from '@core/diagnostics'
import { useT } from './i18n'

const sizeText = (bytes: number) => bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB'

/** One file with the logs, which the person looks at and sends on their own. */
export function Feedback() {
  const t = useT(), { logs } = window.desktop
  const [words, write] = useState(''), [state, setState] = useState<LogState>()
  const [saved, setSaved] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const look = () => void logs.state().then(setState, () => {})
  useEffect(look, [logs])
  const save = async () => {
    setBusy(true); setError(''); setSaved('')
    try { setSaved(await logs.export(words)); look() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <div className="pref-feedback">
    <h3>{t('问题反馈')}</h3>
    <p>{t('遇到卡顿、报错或闪退时，把诊断日志打包发给我们，方便查找原因。')}</p>
    <textarea aria-label={t('遇到了什么问题')} value={words} onChange={e => write(e.target.value)} rows={4} maxLength={5000}
      placeholder={t('遇到了什么问题？大概几点发生的？（可不填）')} />
    <div className="feedback-actions">
      <button className="feedback-save" disabled={busy} onClick={() => void save()}>{t(busy ? '正在打包…' : '打包诊断日志')}</button>
      <button onClick={() => void logs.open()}>{t('打开日志文件夹')}</button>
    </div>
    <p role="status">{saved && t('已存到「下载」文件夹，把这个文件发给我们即可：') + saved}</p>
    {error && <p role="alert">{t('打包没有完成：') + error}</p>}
    <p className="feedback-note">{t('日志只存在这台电脑上，不会自动上传。记录版本、系统、占用、报错和任务状态，不包含对话内容和提示词；报错里可能有文件名。')}
      {state && <br />}{state && t('保留最近 {n} 天，自动清理，目前占用 {size}。').replace('{n}', String(state.days)).replace('{size}', sizeText(state.bytes))}</p>
  </div>
}
