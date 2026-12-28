/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { justUpdated, noteItems, type UpdateState } from '@core/updates'
import { PRODUCT_NAME } from '@core/brand'
import { storageKey } from './store'
import { useT } from './i18n'

// The notes of every release are built into the app, so the version that just took effect can say what changed.
const bundled = import.meta.glob('../../../../docs/releases/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const notesOf = (version: string) => Object.entries(bundled).find(([path]) => path.endsWith('/' + version + '.md'))?.[1]

const announcedKey = 'bohu.updates.announced'
const seenKey = 'bohu.updates.seen'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* Shown again next time. */ } }

type Notice = { kind: 'available' } | { kind: 'installed'; version: string; notes: string }

/** Tells people about a new version with what changed, once when it is found and once after it takes effect. */
export function UpdateNotice() {
  const t = useT()
  const api = window.desktop.updates
  const [state, setState] = useState<UpdateState>()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let active = true
    const off = [api.listen(setState), api.onShow(next => { setState(next); setNotice({ kind: 'available' }) })]
    api.action().then(current => {
      if (!active) return
      setState(current)
      if (current.phase === 'development') return
      const seen = read(seenKey)
      write(seenKey, current.version)
      const notes = notesOf(current.version)
      if (notes && justUpdated(current.version, seen, read(storageKey) !== null))
        setNotice(open => open ?? { kind: 'installed', version: current.version, notes })
    }).catch(() => {})
    return () => { active = false; off.forEach(fn => fn()) }
  }, [api])

  // A version found in the background is announced once. It waits while another notice is open.
  const { phase, next } = state ?? {}
  useEffect(() => {
    if (notice || !next || (phase !== 'ready' && phase !== 'full') || read(announcedKey) === next) return
    write(announcedKey, next)
    setNotice({ kind: 'available' })
  }, [phase, next, notice])

  useEffect(() => {
    const d = dialog.current
    if (!notice || !d || d.open) return
    d.showModal()
    // A modal dialog focuses its first control, the close button. Start on the action instead.
    d.querySelector<HTMLButtonElement>('footer .primary')?.focus()
  }, [notice])

  if (!notice || !state) return null
  const host = document.querySelector('.wb')
  if (!host) return null
  const close = () => { dialog.current?.close(); setNotice(null) }
  const act = (action: 'relaunch' | 'installer') => {
    setBusy(true)
    api.action(action).then(close, close).finally(() => setBusy(false))
  }
  const installed = notice.kind === 'installed'
  const ready = !installed && phase === 'ready'
  const version = installed ? notice.version : next
  const items = noteItems(installed ? notice.notes : state.notes)
  return createPortal(
    <dialog className="wb-dialog update-notice" ref={dialog} aria-labelledby="update-notice-title"
      onKeyDown={e => e.stopPropagation()} onClose={() => setNotice(null)}>
      <header className="wb-heading">
        <strong id="update-notice-title">
          {installed ? t('已更新到 {version}').replace('{version}', version ?? '')
            : t('{name} {version} 可以更新了').replace('{name}', t(PRODUCT_NAME)).replace('{version}', version ?? '')}
        </strong>
        <button onClick={close} aria-label={t('关闭')}><X size={16} /></button>
      </header>
      <div className="update-notice-body">
        <p className="update-notice-lead">
          {installed ? t('本次更新内容') : ready ? t('已在后台下载好，重启后生效。') : t('这个版本需要下载完整安装包。')}
        </p>
        {items.length ? <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
          : <p className="update-notice-empty">{t('这个版本没有附更新说明。')}</p>}
        {ready && <small>{t('重启前请保存正在编辑的文件。')}</small>}
      </div>
      <footer>
        {installed ? <button className="primary" onClick={close}>{t('知道了')}</button> : <>
          <button onClick={close}>{ready ? t('下次打开时更新') : t('稍后')}</button>
          <button className="primary" disabled={busy} onClick={() => act(ready ? 'relaunch' : 'installer')}>
            {ready ? t('立即重启更新') : t('下载安装包')}
          </button>
        </>}
      </footer>
    </dialog>,
    host,
  )
}
