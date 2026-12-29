/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { changelogRange, justUpdated, type ChangelogEntry, type UpdateState } from '@core/updates'
import { PRODUCT_NAME } from '@core/brand'
import { storageKey } from './store'
import { useT } from './i18n'

import { bundledChangelog, Changelog } from './Changelog'
import { UpdateProgress, useUpdate } from './UpdateProgress'

const announcedKey = 'bohu.updates.announced'
const seenKey = 'bohu.updates.seen'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* Shown again next time. */ } }

type Notice = { kind: 'available' } | { kind: 'installed'; version: string; entries: ChangelogEntry[] }

/** Tells people about a new version with what changed, once when it is found and once after it takes effect. */
export function UpdateNotice() {
  const t = useT()
  const api = window.desktop.updates
  const state = useUpdate(s => s.state)
  const asked = useUpdate(s => s.open)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let active = true
    const setState = (state: UpdateState) => useUpdate.setState({ state })
    const off = [api.listen(setState), api.onShow(next => { setState(next); setNotice({ kind: 'available' }) })]
    api.action().then(current => {
      if (!active) return
      setState(current)
      if (current.phase === 'development') return
      const seen = read(seenKey)
      write(seenKey, current.version)
      // Everything since the version last seen, so skipping versions misses nothing.
      const entries = changelogRange(bundledChangelog, seen, current.version)
      if (entries.length && justUpdated(current.version, seen, read(storageKey) !== null))
        setNotice(open => open ?? { kind: 'installed', version: current.version, entries })
    }).catch(() => {})
    return () => { active = false; off.forEach(fn => fn()) }
  }, [api])

  // A version found in the background is announced once. It waits while another notice is open.
  const { phase, next } = state ?? {}
  // Nothing newer after all, so there is nothing to show.
  const kind = notice?.kind
  useEffect(() => { if (kind === 'available' && phase === 'current') { dialog.current?.close(); setNotice(null) } }, [kind, phase])

  useEffect(() => {
    if (kind === 'installed' || !next || (phase !== 'ready' && phase !== 'full') || read(announcedKey) === next) return
    write(announcedKey, next)
    setNotice({ kind: 'available' })
  }, [phase, next, kind])

  useEffect(() => {
    if (!asked) return
    useUpdate.setState({ open: false })
    setNotice({ kind: 'available' })
  }, [asked])

  useEffect(() => {
    const d = dialog.current
    if (!notice || !d || d.open) return
    d.showModal()
    // A modal dialog focuses its first control, the close button. Start on the action instead.
    const action = d.querySelector<HTMLButtonElement>('footer .primary') ?? d.querySelector<HTMLButtonElement>('footer button')
    action?.focus()
  }, [notice])

  if (!notice || !state) return null
  const host = document.querySelector('.wb')
  if (!host) return null
  // Opened while it was still downloading: it becomes the offer to restart, and is not announced twice.
  const close = () => { dialog.current?.close(); setNotice(null) }
  const act = (action: 'relaunch' | 'installer' | 'check') => {
    setBusy(true)
    // After a restart the window stays until the app goes, saying what comes next.
    const done = action === 'installer' ? close : () => {}
    api.action(action).then(done, close).finally(() => setBusy(false))
  }
  const installed = notice.kind === 'installed'
  const ready = !installed && phase === 'ready'
  const downloading = !installed && phase === 'downloading', installing = !installed && phase === 'installing'
  const failed = !installed && phase === 'failed', checking = !installed && phase === 'checking'
  const mac = window.desktop.platform === 'darwin'
  const version = installed ? notice.version : next
  const entries = installed ? notice.entries : state.changelog ?? (state.notes && next ? [{ version: next, notes: state.notes }] : [])
  return createPortal(
    <dialog className="wb-dialog update-notice" ref={dialog} aria-labelledby="update-notice-title"
      onKeyDown={e => e.stopPropagation()} onClose={() => setNotice(null)}>
      <header className="wb-heading">
        <strong id="update-notice-title">
          {installed ? t('已更新到 {version}').replace('{version}', version ?? '') : checking ? t('正在检查更新…') : failed && !next ? t('更新未完成，请稍后重试')
            : t(downloading ? '正在下载{name} {version}' : installing ? '正在更新到{name} {version}' : failed ? '{name} {version} 没有下载完' : '{name} {version} 可以更新了').replace('{name}', t(PRODUCT_NAME)).replace('{version}', version ?? '')}
        </strong>
        <button disabled={installing} onClick={close} aria-label={t('关闭')}><X size={16} /></button>
      </header>
      <div className="update-notice-body">
        <p className="update-notice-lead" role="status">
          {t(installed ? '本次更新内容' : downloading ? '可以继续使用，下载好后再重启。' : failed ? '请检查网络后重试。'
            : installing ? (mac ? '正在重新打开，马上就好。' : '正在关闭唐伯虎，接下来会显示安装进度，装好后自动重新打开。')
            : ready ? (mac ? '已下载好，重启后生效。' : '已下载好。重启时会显示安装进度，装好后自动重新打开。')
            : checking ? '马上就好。' : '这个版本需要下载完整安装包。')}
        </p>
        {downloading && <UpdateProgress state={state} />}
        {installing && <progress className="update-installing" aria-label={t('正在重启更新…')} />}
        {entries.length ? <Changelog entries={entries} current={installed ? notice.version : undefined} />
          : !checking && next && <p className="update-notice-empty">{t('这个版本没有附更新说明。')}</p>}
        {ready && <small>{t('重启前请保存正在编辑的文件。')}</small>}
      </div>
      <footer>
        {installed ? <button className="primary" onClick={close}>{t('知道了')}</button> : <>
          {!installing && <button onClick={close}>{t(ready ? '下次打开时更新' : downloading ? '在后台下载' : '稍后')}</button>}
          {!downloading && !checking && <button className="primary" disabled={busy || installing}
            onClick={() => act(ready ? 'relaunch' : failed ? 'check' : 'installer')}>
            {t(ready ? '立即重启更新' : installing ? '正在重启更新…' : failed ? '重试' : '下载安装包')}
          </button>}
        </>}
      </footer>
    </dialog>,
    host,
  )
}
