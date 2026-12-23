import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { useT } from '../preferences/i18n'
import { browserLogin, cancelLogin, hideLogin, reopenLogin, useBohu } from './store'
import './account.css'

/** Where to go when the browser does not come up by itself. Closing it does not end the sign-in. */
export function LoginDialog() {
  const shown = useBohu((s) => s.dialog)
  return shown ? <Dialog /> : null
}

function Dialog() {
  const t = useT(), dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null)
  const { link, waiting, error } = useBohu()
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
    <dialog ref={dialog} className="login-dialog" aria-labelledby="login-title" onCancel={hideLogin} onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (e.target === e.currentTarget) hideLogin() }}>
      <div>
        <header><h2 id="login-title">{t('在浏览器中登录唐伯虎')}</h2><button aria-label={t('关闭')} onClick={hideLogin}><X /></button></header>
        {!waiting && error ? <>
          <p role="alert" className="login-alert"><TriangleAlert />{t(error)}</p>
          <footer><button onClick={hideLogin}>{t('关闭')}</button><button className="primary" onClick={() => void browserLogin()}>{t('重新登录')}</button></footer>
        </> : <>
          <p role="status">{link?.failed ? <><TriangleAlert />{t('没能自动打开浏览器，请复制下面的地址，自己打开。')}</> : <><LoaderCircle className="account-spin" />{t('正在打开浏览器，登录并授权后会自动回到这里。')}</>}</p>
          <div className="login-link">
            <input ref={field} readOnly aria-label={t('登录地址')} value={link?.url ?? ''} onFocus={(e) => e.target.select()} />
            <button className="primary" disabled={!link} onClick={() => void copy()}>{copied ? <><Check />{t('已复制')}</> : <><Copy />{t('复制地址')}</>}</button>
          </div>
          <small>{t(failed ? '复制失败，地址已选中，请按键盘复制。' : link?.failed ? '地址只能在这台电脑上打开，10 分钟内有效。' : '没有反应？复制地址到这台电脑的浏览器打开，10 分钟内有效。')}</small>
          <footer><button onClick={() => { cancelLogin(); hideLogin() }}>{t('取消登录')}</button><button disabled={!link} onClick={reopenLogin}><ExternalLink />{t('再打开一次')}</button></footer>
        </>}
      </div>
    </dialog>
  )
}
