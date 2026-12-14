import { useEffect, useRef, useState } from 'react'
import { Check, FolderClosed, Keyboard, Paintbrush, Scan, Sparkles, X } from 'lucide-react'
import { locales, type Preferences, type Locale } from '@core/preferences'
import { useAgent } from '../agent/store'
import { desktop, host } from '../sources/runtime'
import { changePreferences, usePreferences } from './store'
import { useT } from './i18n'
import { FolderSettings } from './FolderSettings'
import './settings.css'

const names: Record<Locale, string> = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' }
const sections = [
  ['general', Paintbrush, '外观与语言'],
  ['canvas', Scan, '无限画布'],
  ['folders', FolderClosed, '文件夹显示'],
  ['agent', Sparkles, 'Agent'],
  ['keys', Keyboard, '快捷键'],
] as const
type Flag = { [K in keyof Preferences]: Preferences[K] extends boolean ? K : never }[keyof Preferences]

export function Settings({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [section, choose] = useState<(typeof sections)[number][0]>('general')
  const { settings, temporary } = usePreferences()
  const provider = useAgent((s) => s.provider)
  const t = useT()
  const mod = host.platform === 'darwin' ? '⌘' : 'Ctrl + '
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function toggle(key: Flag, label: string) {
    return (
      <label className="pref-row" key={key}>
        {t(label)}
        <input
          type="checkbox"
          role="switch"
          checked={settings[key]}
          onChange={(e) => changePreferences({ [key]: e.target.checked })}
        />
      </label>
    )
  }
  const languages = locales.map((l) => (
    <option key={l} value={l} lang={l}>
      {names[l]}
    </option>
  ))
  return (
    <dialog
      ref={dialog}
      className="preferences"
      aria-labelledby="pref-title"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="pref-shell">
        <header>
          <h2 id="pref-title">{t('设置')}</h2>
          <button aria-label={t('关闭设置')} onClick={close}>
            <X />
          </button>
        </header>
        <nav aria-label={t('设置分类')}>
          {sections.map(([id, Mark, label]) => (
            <button key={id} aria-pressed={id === section} onClick={() => choose(id)}>
              <Mark />
              {t(label)}
            </button>
          ))}
        </nav>
        <section key={section}>
          {section === 'general' && (
            <>
              <h3>{t('主题')}</h3>
              <div className="pref-themes" role="group" aria-label={t('主题')}>
                {(
                  [
                    ['system', '跟随系统'],
                    ['light', '浅色'],
                    ['dark', '深色'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    data-sample={id}
                    key={id}
                    aria-pressed={settings.theme === id}
                    onClick={() => changePreferences({ theme: id })}
                  >
                    <span aria-hidden="true">
                      <i />
                      <i />
                    </span>
                    {t(label)}
                    {settings.theme === id && <Check />}
                  </button>
                ))}
              </div>
              <label className="pref-row">
                {t('界面语言')}
                <select
                  value={settings.language}
                  onChange={(e) => changePreferences({ language: e.target.value as Preferences['language'] })}
                >
                  <option value="system">{t('跟随系统')}</option>
                  {languages}
                </select>
              </label>
              <label className="pref-row">
                {t('对话字号')}
                <select
                  value={settings.textSize}
                  onChange={(e) =>
                    changePreferences({ textSize: Number(e.target.value) as Preferences['textSize'] })
                  }
                >
                  {[14, 16, 18].map((v) => (
                    <option key={v} value={v}>
                      {v} px
                    </option>
                  ))}
                </select>
              </label>
              {toggle('reduceMotion', '减少动态效果')}
            </>
          )}
          {section === 'canvas' && (
            <>
              <h3>{t('显示')}</h3>
              {toggle('grid', '点阵背景')}
              {toggle('captions', '显示图片和视频文件名')}
              {toggle('showMinimap', '显示小地图')}
              {toggle('overviewStacks', '远景叠放')}
              <h3>{t('手势与操作')}</h3>
              {toggle('snapToNodes', '对齐吸附')}
              <label className="pref-row">
                {t('滚轮行为')}
                <select
                  value={settings.wheelMode}
                  onChange={(e) => changePreferences({ wheelMode: e.target.value as Preferences['wheelMode'] })}
                >
                  <option value="auto">{t('自动识别')}</option>
                  <option value="mouse">{t('滚轮缩放')}</option>
                  <option value="trackpad">{t('双指平移')}</option>
                </select>
              </label>
              <label className="pref-row">
                {t('缩放灵敏度')}
                <select
                  value={settings.zoomSpeed}
                  onChange={(e) =>
                    changePreferences({ zoomSpeed: Number(e.target.value) as Preferences['zoomSpeed'] })
                  }
                >
                  <option value="0.7">{t('慢')}</option>
                  <option value="1">{t('标准')}</option>
                  <option value="1.35">{t('快')}</option>
                </select>
              </label>
            </>
          )}
          {section === 'folders' && <FolderSettings />}
          {section === 'agent' && (
            <>
              {desktop && (
                <label className="pref-row">
                  {t('新会话默认 Agent')}
                  <select
                    value={provider}
                    onChange={(e) =>
                      useAgent.getState().setProvider(e.target.value === 'codex' ? 'codex' : 'claude')
                    }
                  >
                    <option value="codex">Codex</option>
                    <option value="claude">Claude Code</option>
                  </select>
                </label>
              )}
              <label className="pref-row">
                {t('回复语言')}
                <select
                  value={settings.replyLanguage}
                  onChange={(e) =>
                    changePreferences({ replyLanguage: e.target.value as Preferences['replyLanguage'] })
                  }
                >
                  <option value="auto">{t('自动')}</option>
                  {languages}
                </select>
              </label>
              <p>{t('仅影响下一次对话回复，作品语言由创作要求决定。')}</p>
            </>
          )}
          {section === 'keys' && (
            <>
              {[
                [t('设置'), mod + ','],
                [t('搜索会话'), mod + 'K'],
                [t('适合画布'), mod + '0'],
                [t('放大'), mod + '+'],
                [t('缩小'), mod + '−'],
                [t('打组'), mod + 'G'],
                [t('撤销上一步'), mod + 'Z'],
                [t('关闭'), 'Esc'],
              ].map(([label, key]) => (
                <div key={key} className="pref-row">
                  {label}
                  <kbd>{key}</kbd>
                </div>
              ))}
            </>
          )}
          {temporary && <p role="alert">{t('当前设备无法保存设置，刷新后将恢复默认值。')}</p>}
        </section>
      </div>
    </dialog>
  )
}
