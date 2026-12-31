import { Select } from '../ui/Select'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, FolderClosed, Keyboard, ImagePlay, CircleArrowDown, Smartphone, Paintbrush, Scan, Sparkles, X, Clapperboard, LifeBuoy, Share2 } from 'lucide-react'
import { type Preferences } from '@core/preferences'
import type { Entry } from '@core/types'
import { samplePath } from '../guide/store'
import { openProjectPath, toast } from '../ui/ops'
import { answered } from '../ui/confirm'
import { useAgent } from '../agent/store'
import { desktop, native, host, phone } from '../sources/runtime'
import { changePreferences, usePreferences } from './store'
import { useT } from './i18n'
import { FolderSettings } from './FolderSettings'
import { AppearanceSettings, CanvasColor } from './AppearanceSettings'
import { BohuAccount } from './BohuAccount'
import { CodexConnection } from './CodexConnection'
import { MediaPanel, type Unsaved } from './MediaSettings'
import { FfmpegSettings } from './FfmpegSettings'
import { UpdateSettings } from './UpdateSettings'
import { Feedback } from './Feedback'
import { UsageSwitch } from './UsageReports'
import { PhoneAccess } from './PhoneAccess'
import { WorksPanel } from '../works/WorksPanel'
import { goBack, useBack, useMobile } from '../mobile/nav'
import './settings.css'

import { languages } from './languages'
const sections = [
  ['general', Paintbrush, '外观与语言'],
  ['canvas', Scan, '无限画布'],
  ['folders', FolderClosed, '文件夹显示'],
  ['agent', Sparkles, 'Agent'],
  ['media', ImagePlay, '生成服务'],
  ['works', Share2, '我的作品'],
  ['tools', Clapperboard, '视频工具'],
  ['phone', Smartphone, '手机访问'],
  ['keys', Keyboard, '快捷键'],
  ['updates', CircleArrowDown, '软件更新'],
  ['feedback', LifeBuoy, '问题反馈'],
] as const
type Flag = { [K in keyof Preferences]: Preferences[K] extends boolean ? K : never }[keyof Preferences]

export function Settings({ close: leave, start = 'general', guide, onRoot }: { close: () => void; start?: (typeof sections)[number][0]; guide: () => void; onRoot: (entry: Entry) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [section, choose] = useState<(typeof sections)[number][0]>(start)
  const { settings, temporary, locale } = usePreferences()
  const provider = useAgent((s) => s.provider)
  const t = useT()
  const mobile = useMobile()
  const unsaved = useRef<Unsaved>(null)
  /** Goes on, unless there are changes the person would rather keep. */
  const after = async (go: () => void) => {
    if (unsaved.current) {
      const answer = await answered({ title: t('要保存生成偏好的修改吗？'), detail: t('不保存的话，仍按上次保存的内容生效。'), action: t('不保存'), better: t('保存'), stay: t('继续编辑') })
      // Not saved after all: the settings stay, and say so.
      if (!answer || answer === 'better' && !await unsaved.current?.()) return
      unsaved.current = null
    }
    go()
  }
  const close = () => void after(leave)
  useBack(mobile, close)
  const mod = host.platform === 'darwin' ? '⌘' : 'Ctrl + '
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function openSample() {
    try { if (await openProjectPath(await samplePath(locale), onRoot)) close() }
    catch (error) { toast(t('示例项目没有打开：') + (error instanceof Error ? error.message : String(error)), { kind: 'bad' }) }
  }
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
  return (
    <dialog
      ref={dialog}
      className="preferences"
      aria-labelledby="pref-title"
      onCancel={(e) => { e.preventDefault(); close() }}
      // The browser may close it without asking when Esc is pressed again.
      onClose={() => { if (dialog.current && !dialog.current.open) leave() }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="pref-shell">
        <header>
          {mobile && <button className="phone-back" aria-label={t('返回')} onClick={goBack}><ChevronLeft /></button>}
          <h2 id="pref-title">{t(mobile ? sections.find(([id]) => id === section)![2] : '设置')}</h2>
          <button aria-label={t('关闭设置')} onClick={close}>
            <X />
          </button>
        </header>
        <nav aria-label={t('设置分类')}>
          {sections.filter(([id]) => phone ? id === 'general' || id === 'canvas' : native || !['media', 'works', 'tools', 'phone', 'updates', 'feedback'].includes(id)).map(([id, Mark, label]) => (
            <button key={id} aria-pressed={id === section} onClick={() => { if (id !== section) void after(() => choose(id)) }}>
              <Mark />
              {t(label)}
            </button>
          ))}
        </nav>
        <section key={section}>
          {section === 'media' && <MediaPanel unsaved={unsaved} />}
          {section === 'works' && <WorksPanel />}
          {section === 'tools' && <FfmpegSettings />}
          {section === 'phone' && <PhoneAccess />}
          {section === 'updates' && <UpdateSettings />}
          {section === 'feedback' && <><Feedback /><UsageSwitch /></>}
          {section === 'general' && (
            <>
              <AppearanceSettings />
              <div className="pref-row">
                {t('界面语言')}
                <Select
                  label={t('界面语言')}
                  value={settings.language}
                  options={[{ value: 'system' as const, label: t('跟随系统') }, ...languages]}
                  onChange={(language) => changePreferences({ language })}
                />
              </div>
              <div className="pref-row">
                {t('对话字号')}
                <Select
                  label={t('对话字号')}
                  value={settings.textSize}
                  options={[14, 16, 18].map((value) => ({
                    value: value as Preferences['textSize'],
                    label: value + ' px',
                  }))}
                  onChange={(textSize) => changePreferences({ textSize })}
                />
              </div>
              {toggle('reduceMotion', '减少动态效果')}
              {native && <div className="pref-row pref-guide">
                {t('新手引导')}
                <span>
                  <button onClick={() => void openSample()}>{t('打开示例项目')}</button>
                  <button onClick={guide}>{t('再看一遍')}</button>
                </span>
              </div>}
            </>
          )}
          {section === 'canvas' && (
            <>
              <h3>{t('显示')}</h3>
              <CanvasColor />
              {toggle('grid', '点阵背景')}
              {toggle('captions', '显示图片和视频文件名')}
              {toggle('showMinimap', '显示小地图')}
              {toggle('overviewStacks', '远景叠放')}
              <h3>{t('手势与操作')}</h3>
              {toggle('snapToNodes', '对齐吸附')}
              <div className="pref-row">
                {t('滚轮行为')}
                <Select
                  label={t('滚轮行为')}
                  value={settings.wheelMode}
                  options={[
                    { value: 'auto', label: t('自动识别') },
                    { value: 'mouse', label: t('滚轮缩放') },
                    { value: 'trackpad', label: t('双指平移') },
                  ]}
                  onChange={(wheelMode) => changePreferences({ wheelMode })}
                />
              </div>
              <div className="pref-row">
                {t('缩放灵敏度')}
                <Select
                  label={t('缩放灵敏度')}
                  value={settings.zoomSpeed}
                  options={[
                    { value: 0.7, label: t('慢') },
                    { value: 1, label: t('标准') },
                    { value: 1.35, label: t('快') },
                  ]}
                  onChange={(zoomSpeed) => changePreferences({ zoomSpeed })}
                />
              </div>
            </>
          )}
          {section === 'folders' && <FolderSettings />}
          {section === 'agent' && (
            <>
              {desktop && (
                <div className="pref-row">
                  {t('新会话默认 Agent')}
                  <Select
                    label={t('新会话默认 Agent')}
                    value={provider}
                    options={[
                      { value: 'codex', label: 'Codex' },
                      { value: 'claude', label: 'Claude Code' },
                    ]}
                    onChange={(value) => useAgent.getState().setProvider(value)}
                  />
                </div>
              )}
              <div className="pref-row">
                {t('回复语言')}
                <Select
                  label={t('回复语言')}
                  value={settings.replyLanguage}
                  options={[{ value: 'auto' as const, label: t('自动') }, ...languages]}
                  onChange={(replyLanguage) => changePreferences({ replyLanguage })}
                />
              </div>
              <p>{t('仅影响下一次对话回复，作品语言由创作要求决定。')}</p>
              {desktop && <BohuAccount />}
              {desktop && <CodexConnection />}
            </>
          )}
          {section === 'keys' && (
            <>
              {[
                [t('设置'), mod + ','],
                [t('搜索会话'), mod + 'K'],
                [t('搜索项目'), mod + 'Shift + F'],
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
