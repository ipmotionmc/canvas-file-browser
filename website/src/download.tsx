import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Check, Copy, Download, FolderOpen, KeyRound, Terminal } from 'lucide-react'
import { newer } from '@core/macRelease'
import { changelogIndex, noteItems, type ChangelogEntry } from '@core/updates'
import changelogDates from '../../docs/releases/index.json'
import mac from '../mac-release.json'
import windows from '../windows-release.json'
import logo from '../../src/brand/logo-cn.svg'
import icon from '../../src/brand/app-icon.png'
import '../../src/brand/favicon'
import './styles/download.css'

interface Release { version: string; size: number; sha256: string; date?: string; notes?: string }
const pinned: Record<'mac' | 'windows', Release> = { mac, windows }

// Notes of every release, built into the page. A release published after this page was built still shows
// its own notes from its release file.
const noteFiles = import.meta.glob('../../docs/releases/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const history: ChangelogEntry[] = changelogIndex(changelogDates)
  .flatMap(entry => {
    const notes = Object.entries(noteFiles).find(([path]) => path.endsWith('/' + entry.version + '.md'))?.[1]
    return notes ? [{ ...entry, notes }] : []
  })
  .sort((a, b) => newer(a.version, b.version) ? -1 : 1)
type Platform = keyof typeof pinned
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

function Installer({ platform, onRelease }: { platform: Platform; onRelease?: (release: Release) => void }) {
  const apple = platform === 'mac'
  const [release, set] = useState(pinned[platform])
  useEffect(() => {
    const controller = new AbortController()
    // Accept only newer version coordinates. Never navigate to a URL supplied by a manifest.
    fetch('../' + platform + '-release.json', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const item = await response.json()
        // The same version may come back with its date and notes, but never as a different file.
        const same = item.version === pinned[platform].version
        if ((newer(item.version, pinned[platform].version) || (same && item.sha256 === pinned[platform].sha256)) &&
            Number.isSafeInteger(item.size) && item.size > 0 && /^[a-f0-9]{64}$/.test(item.sha256)) {
          set(item)
          onRelease?.(item)
        }
      }).catch(() => {})
    return () => controller.abort()
  }, [platform, onRelease])
  const name = apple ? 'macOS' : 'Windows'
  function countClick() {
    // An optional same-origin signal. The normal download works even if this fails.
    void fetch('../' + platform + '-release.json?download-click=' + release.version, {
      cache: 'no-store', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
    }).catch(() => {})
  }
  return <article>
    <div className="platform">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        {apple ? <path d="M17.15 1c.1 1.36-.52 2.77-1.26 3.64-.82.96-2.16 1.72-3.47 1.62-.15-1.3.46-2.65 1.26-3.56A5.5 5.5 0 0 1 17.15 1ZM21 17.2c-.42 1.24-.94 2.33-1.7 3.43-1.07 1.53-2.03 2.84-3.68 2.78-1.42-.04-1.97-.92-3.8-.92s-2.46.89-3.85.95c-1.55.06-2.67-1.46-3.73-3.01-2.65-3.84-3.47-9.37-.77-12.13a5.1 5.1 0 0 1 4.02-1.87c1.55-.01 3.06 1.02 4.06 1.02.97 0 2.76-1.25 4.62-1.06 1.48.07 3.03.6 4.13 2.22-3.77 2.27-3.45 7.18.7 8.59Z" /> :
          <path fill="#1671cc" d="M1 2h10v10H1zm11.4 0h10v10h-10zM1 13.4h10v10H1zm11.4 0h10v10h-10z" />}
      </svg>
      <div><h2>{name}</h2><span>{apple ? 'Apple 芯片 · ARM64' : 'Intel / AMD · x64'}</span></div>
    </div>
    {/* Installers come from the CDN; the site's redirect counts each download on the way. */}
    <a className="download" href={'../api/download/' + platform + '?v=' + release.version} onClick={countClick}>
      <Download size={17} />下载 {name} 版
    </a>
    <div className="meta">v{release.version}{release.date && ' · ' + release.date + ' 更新'} · {apple ? 'DMG' : 'EXE'} · {(release.size / 1e6).toFixed(1)} MB</div>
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
  return <>
    <header><a href="../"><img src={logo} width="112" alt="唐伯虎" /></a>
      <a href="../"><ArrowLeft size={16} />创作回放</a></header>
    <main>
      <section className="intro">
        <img src={icon} width="76" height="76" alt="" />
        <h1>下载唐伯虎</h1>
        <p>{mobile ? '在电脑上打开此页，下载桌面客户端。' : '把本地文件夹变成无限画布，和 AI 一起创作。'}</p>
        {mobile && <CopyLink />}
      </section>
      <div className="platforms">
        <Installer platform={first} onRelease={seen} /><Installer platform={first === 'mac' ? 'windows' : 'mac'} onRelease={seen} />
      </div>
      <section className="setup">
        <h2>第一次使用</h2>
        <p><FolderOpen />选择一个本地文件夹作为项目，已有文件会显示在画布上。</p>
        <p><Terminal /><span>没有 Codex 也没关系：在客户端一键安装，登录唐伯虎账号就能用账号额度和 Agent 对话。</span></p>
        <p><KeyRound />生图、生视频可以用唐伯虎账号的媒体积分，也可以在「设置 → 生成服务」填写自己的 PPIO 或 Novita API Key。</p>
      </section>
      <Changelog latest={latest} />
      {!mobile && <footer><CopyLink /></footer>}
    </main>
  </>
}
createRoot(document.getElementById('root')!).render(<Downloads />)
