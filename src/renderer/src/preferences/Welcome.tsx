import { useState, useEffect, type ReactNode } from 'react'
import { ArrowRight, Check, Clapperboard, FolderOpen, Languages } from 'lucide-react'
import { builtins } from '@core/skins'
import type { Entry } from '@core/types'
import { changePreferences, usePreferences } from './store'
import { languages } from './languages'
import { useT } from './i18n'
import { Select } from '../ui/Select'
import { CanvasPreview, SkinPreview } from './AppearanceSettings'
import { CodexConnection } from './CodexConnection'
import { askForGuide, samplePath } from '../guide/store'
import { recentFolders } from '../workbench/sessionProjects'
import './settings.css'
import './welcome.css'

const pending = 'bohu.welcome.pending'

// Existing projects predate onboarding. Resume setup only if it was interrupted.
export function DesktopStart({ children }: { children: ReactNode }) {
  const [stage, show] = useState<'loading' | 'welcome' | 'work'>('loading')
  const [folder, setFolder] = useState<Entry | null>(null)
  useEffect(() => {
    void window.desktop.root().then(root => {
      let resume = false
      try { resume = localStorage.getItem(pending) === '1' } catch { /* Storage is optional. */ }
      setFolder(root)
      show(!root || resume ? 'welcome' : 'work')
    }, () => show('welcome'))
  }, [])
  if (stage === 'loading') return null
  if (stage === 'work') return children
  return <Welcome folder={folder} onFolder={setFolder} done={() => {
    // This page also comes back when the last project was moved away. Whoever has opened projects knows the way.
    if (!recentFolders().length) askForGuide()
    try { localStorage.removeItem(pending) } catch { /* The main process also remembers the root. */ }
    show('work')
  }} />
}

function Welcome({ folder, onFolder, done }: { folder: Entry | null; onFolder: (entry: Entry) => void; done: () => void }) {
  const t = useT()
  const { settings, palette, dark, locale } = usePreferences()
  const [error, setError] = useState(false)
  const [picking, setPicking] = useState(false)
  useEffect(() => {
    window.desktop.updates.mounted()
    try { localStorage.setItem(pending, '1') } catch { /* Keep working without storage. */ }
  }, [])
  async function pick() {
    setPicking(true)
    setError(false)
    try {
      const selected = await window.desktop.pickRoot()
      if (selected) onFolder(selected)
    } catch { setError(true) }
    finally { setPicking(false) }
  }
  // People who only want to look around need no folder of their own, no account and no agent.
  async function trySample() {
    setPicking(true)
    setError(false)
    try {
      const entry = await window.desktop.setRoot(await samplePath(locale))
      if (!entry) throw Error()
      onFolder(entry)
      done()
    } catch { setError(true); setPicking(false) }
  }
  return (
    <main className="wb welcome">
      <div className="welcome-top">
        <Languages aria-hidden />
        <Select label={t('界面语言')} value={settings.language}
          options={[{ value: 'system' as const, label: t('跟随系统') }, ...languages]}
          onChange={language => changePreferences({ language })} />
      </div>
      <div className="welcome-body">
        <div className="welcome-title">
          <img alt="" width="58" height="58" src={new URL('../../../brand/app-icon.png', import.meta.url).href} />
          <h1>{t('欢迎使用唐伯虎')}</h1>
        </div>
        <div className="welcome-themes">
          <div className="welcome-heading">
            <strong>{t('主题')}</strong>
            <button aria-pressed={settings.theme === 'system'}
              onClick={() => changePreferences({ theme: settings.theme === 'system' ? (dark ? 'dark' : 'light') : 'system' })}>
              {settings.theme === 'system' && <Check />}{t('跟随系统')}
            </button>
          </div>
          <div className="skin-gallery" role="group" aria-label={t('主题')}>
            {builtins.map(skin => <button key={skin.id} data-skin-id={skin.id}
              aria-pressed={skin.id === palette.id}
              onClick={() => changePreferences({ theme: skin.dark ? 'dark' : 'light', [skin.dark ? 'darkSkin' : 'lightSkin']: skin.id })}>
              <SkinPreview skin={skin} />
              <span>{t(skin.name)}</span>
              {skin.id === palette.id && <Check />}
            </button>)}
          </div>
          {/* What the canvas will look like with this theme, before anything is open. */}
          <CanvasPreview />
        </div>
        <div className="setup-line welcome-folder">
          <div className="setup-symbol"><FolderOpen /></div>
          <div className="setup-description">
            <strong>{folder ? folder.name : t('项目文件夹')}</strong>
            <div title={folder?.path}>{folder ? folder.path : t('选择或新建本地文件夹，里面的文件会显示在画布上。')}</div>
            {error && <div role="alert">{t('无法打开项目目录')}</div>}
          </div>
          <button className="welcome-choose" data-chosen={!!folder} disabled={picking} onClick={() => void pick()}>
            {t(folder ? '更换文件夹' : '选择文件夹')}
          </button>
        </div>
        <button className="welcome-sample" disabled={picking} onClick={() => void trySample()}>
          <Clapperboard aria-hidden />
          <span><b>{t('先用示例项目逛逛')}</b>{t('一支做好的短片，不用登录，也不用准备素材')}</span>
          <ArrowRight aria-hidden />
        </button>
        <CodexConnection enter={done} hasFolder={!!folder && !picking} />
      </div>
    </main>
  )
}
