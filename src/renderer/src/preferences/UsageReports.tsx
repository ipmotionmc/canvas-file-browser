import { useEffect, useState } from 'react'
import type { UsageReportsState } from '@core/usageReports'
import { useT } from './i18n'

/** On and off. Turned off, what was not sent yet and the installation's number are deleted. */
export function UsageSwitch() {
  const t = useT(), api = window.desktop.usageReports
  const [state, set] = useState<UsageReportsState>()
  useEffect(() => { void api.state().then(set, () => {}) }, [api])
  if (!state?.available) return null
  return <div className="pref-usage">
    <label className="pref-row">
      {t('匿名使用统计')}
      <input type="checkbox" role="switch" checked={state.on} onChange={e => void api.turn(e.target.checked).then(set, () => {})} />
    </label>
    <p>{t('只有次数、版本、系统、模型名称、耗时和出错类别，用来改进唐伯虎。不包含对话、提示词、文件名、路径和账号。每次安装用一个随机编号，关闭后编号会删除。')}</p>
  </div>
}

/** Says once that the client counts. Until this has been on screen for a while, nothing is sent. */
export function UsageNotice() {
  const t = useT(), api = window.desktop.usageReports
  const [open, show] = useState(false)
  useEffect(() => { void api.state().then(state => show(state.available && state.on && !state.told), () => {}) }, [api])
  useEffect(() => {
    if (!open) return
    let seen = 0
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && document.hasFocus() && ++seen === 10) void api.told() }, 1000)
    return () => clearInterval(timer)
  }, [open, api])
  if (!open) return null
  const close = (act: () => Promise<unknown>) => { show(false); void act().catch(() => {}) }
  return <aside className="usage-notice" role="status">
    <p>{t('唐伯虎会匿名统计使用次数和出错类别，用来改进产品。')}<br /><span>{t('不包含对话、提示词、文件名和账号，可随时在「设置 → 问题反馈」关闭。')}</span></p>
    <div>
      <button onClick={() => close(() => api.turn(false))}>{t('关闭统计')}</button>
      <button className="primary" onClick={() => close(api.told)}>{t('知道了')}</button>
    </div>
  </aside>
}
