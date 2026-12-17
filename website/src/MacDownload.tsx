import { useEffect, useState } from 'react'
import { Check, Copy, Download } from 'lucide-react'
import { installerName, newer, origin } from '@core/macRelease'
import pinned from '../mac-release.json'
import { Dialog } from './Dialog'
import { isPhoneScreen } from './PhoneViewport'
import './styles/macDownload.css'

// Never accept a download host or arbitrary path from the page or the metadata.
function MacInstaller({ close }: { close: () => void }) {
  const [release, setRelease] = useState(pinned)
  const [phone] = useState(isPhoneScreen)
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch(import.meta.env.BASE_URL + 'mac-release.json', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const item = await response.json()
        if (newer(item.version, pinned.version) && Number.isSafeInteger(item.size) && item.size > 0)
          setRelease({ version: item.version, size: item.size })
      })
      .catch(() => {}) // The build includes the last verified release for offline/stale edges.
    return () => controller.abort()
  }, [])
  const href = origin + installerName(release.version)
  async function copy() {
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set('download', 'mac')
    try {
      await navigator.clipboard.writeText(url.href)
      setCopied(true)
    } catch { setManual(url.href) }
  }
  return (
    <Dialog className="mac-install" title="下载唐伯虎" onClose={close}>
      <div className="mac-version">
        <img src={new URL('../../src/brand/app-icon.png', import.meta.url).href} width="64" height="64" alt="" />
        <div><strong>Mac 版 · Apple 芯片</strong>
          <p>v{release.version} 内测版 · DMG · {Math.round(release.size / 1_000_000)} MB</p>
        </div>
      </div>
      <div className="mac-actions" data-phone={phone}>
        <a className="mac-file" href={href} download={installerName(release.version)}>
          <Download size={17} />下载安装包
        </a>
        <button className="mac-copy" onClick={copy} aria-live="polite">
          {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '链接已复制' : '复制下载页链接'}
        </button>
      </div>
      {manual && <input aria-label="下载页链接" className="share-url" readOnly value={manual}
        onFocus={e => e.target.select()} onClick={e => e.currentTarget.select()} />}
      {phone && <p className="mac-phone">把链接发到 Mac 上打开，即可下载最新版。</p>}
      <div className="mac-notes">
        <p>打开 DMG，将唐伯虎拖入「应用程序」。内测版尚未通过 Apple 公证，首次打开可能受限。<a
          href="https://support.apple.com/zh-cn/102445" target="_blank" rel="noopener noreferrer">查看说明</a></p>
        <p>首次打开请选择项目文件夹。Agent 对话需要登录 Codex。生图、生视频需要自备 PPIO 或 Novita API Key，可在欢迎页或「设置 → 生成服务」填写。</p>
      </div>
    </Dialog>
  )
}

export function MacDownload() {
  const [open, show] = useState(() => new URLSearchParams(location.search).get('download') === 'mac')
  function close() {
    show(false)
    const url = new URL(location.href)
    if (url.searchParams.has('download')) {
      url.searchParams.delete('download')
      history.replaceState(history.state, '', url)
    }
  }
  return <>
    <button className="mac-download" onClick={() => show(true)} aria-haspopup="dialog">
      <Download size={16} />下载 Mac 版
    </button>
    {open && <MacInstaller close={close} />}
  </>
}
