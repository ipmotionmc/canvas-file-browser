import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, Copy, Download } from 'lucide-react'
import { newer } from '@core/macRelease'
import { changelogIndex, noteItems, type ChangelogEntry } from '@core/updates'
import changelogDates from '../../docs/releases/index.json'
import { useRelease, type Platform, type Release } from './release'
import { Account } from './account'
import { countDownload, countVisit } from './analytics'
import { SiteFooter, SiteHeader } from './site/Chrome'
import workspace from './site/media/app-ws.webp'
import '../../src/brand/favicon'
import './site/site.css'
import './styles/account.css'
import './styles/download.css'

// Notes of every release, built into the page. A release published after this page was built still shows
// its own notes from its release file.
const noteFiles = import.meta.glob('../../docs/releases/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const history: ChangelogEntry[] = changelogIndex(changelogDates)
  .flatMap(entry => {
    const notes = Object.entries(noteFiles).find(([path]) => path.endsWith('/' + entry.version + '.md'))?.[1]
    return notes ? [{ ...entry, notes }] : []
  })
  .sort((a, b) => newer(a.version, b.version) ? -1 : 1)
const mobile = /Android|iPhone|iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 0 && innerWidth <= 720) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const first: Platform = /Win/.test(navigator.platform) ? 'windows' : 'mac'

function CopyLink() {
  const [state, set] = useState<'idle' | 'copied' | 'manual'>('idle')
  const url = new URL('./', location.href).href
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => set('idle'), 2000)
    return () => clearTimeout(timer)
  }, [state])
  async function copy() {
    try { await navigator.clipboard.writeText(url); set('copied') }
    catch { set('manual') }
  }
  return state === 'manual' ? <input aria-label="下载页链接" readOnly value={url} autoFocus
    onFocus={e => e.target.select()} onClick={e => e.currentTarget.select()} /> :
    <button onClick={copy} aria-live="polite">{state === 'copied'
      ? <><Check size={15} />已复制链接</> : <><Copy size={15} />复制下载页链接</>}</button>
}

function Installer({ platform, main = false, onRelease }: { platform: Platform; main?: boolean; onRelease?: (release: Release) => void }) {
  const apple = platform === 'mac'
  const release = useRelease(platform, '../', onRelease)
  const name = apple ? 'macOS' : 'Windows'
  function countClick() {
    countDownload(platform, release.version)
    // An optional same-origin signal. The normal download works even if this fails.
    void fetch('../' + platform + '-release.json?download-click=' + release.version, {
      cache: 'no-store', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
    }).catch(() => {})
  }
  return <article data-main={main || undefined}>
    <div className="platform">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        {apple ? <path d="M17.15 1c.1 1.36-.52 2.77-1.26 3.64-.82.96-2.16 1.72-3.47 1.62-.15-1.3.46-2.65 1.26-3.56A5.5 5.5 0 0 1 17.15 1ZM21 17.2c-.42 1.24-.94 2.33-1.7 3.43-1.07 1.53-2.03 2.84-3.68 2.78-1.42-.04-1.97-.92-3.8-.92s-2.46.89-3.85.95c-1.55.06-2.67-1.46-3.73-3.01-2.65-3.84-3.47-9.37-.77-12.13a5.1 5.1 0 0 1 4.02-1.87c1.55-.01 3.06 1.02 4.06 1.02.97 0 2.76-1.25 4.62-1.06 1.48.07 3.03.6 4.13 2.22-3.77 2.27-3.45 7.18.7 8.59Z" /> :
          <path d="M1 2h10v10H1zm11.4 0h10v10h-10zM1 13.4h10v10H1zm11.4 0h10v10h-10z" />}
      </svg>
      <div><h2>{name}</h2><span>{apple ? 'Apple 芯片 · ARM64' : 'Intel / AMD · x64'}</span></div>
    </div>
    {/* Installers come from the CDN; the site's redirect counts each download on the way. */}
    <a className={main ? 'cta' : 'cta line'} href={'../api/download/' + platform + '?v=' + release.version} onClick={countClick}>
      <Download size={18} />下载 {name} 版
    </a>
    <dl className="meta">
      <div><dt>版本</dt><dd>{release.version}</dd></div>
      {release.date && <div><dt>更新</dt><dd><time dateTime={release.date}>{release.date}</time></dd></div>}
      <div><dt>{apple ? 'DMG' : 'EXE'}</dt><dd>{(release.size / 1e6).toFixed(1)} MB</dd></div>
    </dl>
    <p>{apple ? <>打开 DMG，将唐伯虎拖入「应用程序」。内测版尚未通过 Apple 公证，<a
      href="https://support.apple.com/zh-cn/102445" target="_blank" rel="noopener noreferrer">查看打开说明</a>。</> :
      '运行 EXE，按向导完成安装。内测版尚未签名，系统可能提示发布者未知。'}</p>
    <details><summary>SHA-256 校验值</summary><code>{release.sha256}</code></details>
  </article>
}

/** What changed, newest first, with the date of each release. */
function Changelog({ latest }: { latest?: Release }) {
  const entries = latest?.notes && !history.some(entry => entry.version === latest.version) && (!history[0] || newer(latest.version, history[0].version))
    ? [{ version: latest.version, date: latest.date, notes: latest.notes }, ...history] : history
  if (!entries.length) return null
  return <section className="changelog" id="changelog">
    <h2>更新日志</h2>
    {entries.map((entry, i) => <details key={entry.version} open={i === 0}>
      <summary><strong>v{entry.version}</strong>{entry.date && <time dateTime={entry.date}>{entry.date}</time>}{i === 0 && <em>最新</em>}</summary>
      <ul>{noteItems(entry.notes).map((item, j) => <li key={j}>{item}</li>)}</ul>
    </details>)}
  </section>
}

function Downloads() {
  const [latest, setLatest] = useState<Release>()
  const seen = useCallback((release: Release) => setLatest(previous => !previous || newer(release.version, previous.version) ? release : previous), [])
  return <div className="downloads">
    <SiteHeader root="../" here="download"><Account /></SiteHeader>
    <main>
      <section className="intro">
        <h1>下载唐伯虎</h1>
        <div>
          <p>{mobile ? '唐伯虎是桌面客户端。在电脑上打开这个页面，就能下载。' : '把本地文件夹摊成无限画布，和 AI 一起创作。'}</p>
          <CopyLink />
        </div>
      </section>
      <div className="platforms">
        <Installer platform={first} main onRelease={seen} />
        <Installer platform={first === 'mac' ? 'windows' : 'mac'} onRelease={seen} />
      </div>
      <img className="preview" src={workspace} width="2000" height="1250" alt="唐伯虎主界面：左侧是对话，右侧是铺着项目文件的画布" />
      <section className="setup">
        <h2>第一次使用</h2>
        <ol>
          <li><h3>选一个文件夹</h3><p>选择一个本地文件夹作为项目，已有文件会显示在画布上。</p></li>
          <li><h3>接上 Agent</h3><p>没有 Codex 也没关系：在客户端一键安装，登录唐伯虎账号就能用账号额度和 Agent 对话。</p></li>
          <li><h3>开始生成</h3><p>生图、生视频可以用唐伯虎账号的媒体积分，也可以在「设置 → 生成服务」填写自己的 PPIO 或 Novita API Key。</p></li>
        </ol>
      </section>
      <Changelog latest={latest} />
    </main>
    <SiteFooter root="../" />
  </div>
}
countVisit('download')
createRoot(document.getElementById('root')!).render(<Downloads />)
