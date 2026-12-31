import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import type { BohuLogin } from '@core/bohuAccount'
import { useT } from '../preferences/i18n'
import { browserLogin, cancelLogin, hideLogin, reopenLogin, useBohu } from './store'
import './account.css'

/** Where to go when the browser does not come up by itself. Closing it does not end the sign-in. */
export function LoginDialog() {
  const shown = useBohu((s) => s.dialog)
  return shown ? <Dialog /> : null
}

function Dialog() {
  const t = useT(), { link, waiting, error } = useBohu()
  return <BrowserLogin title={t('在浏览器中登录唐伯虎')} link={link} error={waiting ? '' : error} hide={hideLogin} cancel={() => { cancelLogin(); hideLogin() }} again={reopenLogin} retry={() => void browserLogin()} />
}

/** Waits for a sign-in that goes on in the browser. @param hide goes on waiting without the dialog. It is left out where that makes no sense. */
export function BrowserLogin({ title, link, error, hide, cancel, again, retry }: { title: string; link: BohuLogin | null; error: string; hide?: () => void; cancel: () => void; again: () => void; retry: () => void }) {
  const t = useT(), dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null), leave = hide ?? cancel
  const [copied, setCopied] = useState(false), [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => { setCopied(false); setFailed(false) }, [link?.url])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try { await window.desktop.copyText(link!.url); setFailed(false); setCopied(true) }
    // Selected, so the usual keys still copy it.
    catch { field.current?.select(); setFailed(true) }
  }
  return (
    <dialog ref={dialog} className="login-dialog" aria-labelledby="login-title" onCancel={(e) => { e.preventDefault(); leave() }} onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (hide && e.target === e.currentTarget) hide() }}>
      <div>
        <header><h2 id="login-title">{title}</h2><button type="button" aria-label={t('关闭')} onClick={leave}><X /></button></header>
        {error ? <>
          <p role="alert" className="login-alert"><TriangleAlert />{t(error)}</p>
          <footer><button onClick={leave}>{t('关闭')}</button><button className="primary" onClick={retry}>{t('重新登录')}</button></footer>
        </> : <>
          <p role="status">{link?.failed ? <><TriangleAlert />{t('没能自动打开浏览器，请复制下面的地址，自己打开。')}</> : <><LoaderCircle className="account-spin" />{t('正在打开浏览器，登录并授权后会自动回到这里。')}</>}</p>
          <div className="login-link">
            <input ref={field} readOnly aria-label={t('登录地址')} value={link?.url ?? ''} onFocus={(e) => e.target.select()} />
            <button className="primary" disabled={!link} onClick={() => void copy()}>{copied ? <><Check />{t('已复制')}</> : <><Copy />{t('复制地址')}</>}</button>
          </div>
          <small>{t(failed ? '复制失败，地址已选中，请按键盘复制。' : link?.failed ? '地址只能在这台电脑上打开，10 分钟内有效。' : '没有反应？复制地址到这台电脑的浏览器打开，10 分钟内有效。')}</small>
          <footer><button onClick={cancel}>{t('取消登录')}</button><button disabled={!link} onClick={again}><ExternalLink />{t('再打开一次')}</button></footer>
        </>}
      </div>
    </dialog>
  )
}
