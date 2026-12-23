import { useEffect } from 'react'
import { LoaderCircle, UserRound } from 'lucide-react'
import { tokenText } from '@core/usage'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { browserLogin, loadBohu, showLogin, useBohu } from './store'
import './account.css'

/** The sidebar's account, in the footer row: who is signed in, or a way to sign in through the website. */
export function AccountEntry({ open }: { open: () => void }) {
  const t = useT(), locale = usePreferences((s) => s.locale)
  const { status, waiting } = useBohu()
  useEffect(() => { void loadBohu() }, [])
  if (!status) return <div className="account-entry" aria-hidden />
  if (waiting) return (
    <button className="account-entry" title={t('查看登录地址')} onClick={showLogin}>
      <LoaderCircle className="account-spin" /><span className="account-name">{t('等待授权…')}</span>
    </button>
  )
  if (!status.signedIn) return (
    <button className="account-entry" title={t('在浏览器中登录唐伯虎账号')} onClick={() => void browserLogin()}>
      <span className="account-avatar"><UserRound /></span><span className="account-name">{t('登录')}</span>
    </button>
  )
  const name = status.user?.name ?? t('唐伯虎账号'), w = status.wallet
  const note = status.gift === 'preparing' ? t('礼物准备中') : w ? tokenText(w.remaining, locale) + ' Token' + (w.media ? ' · ' + w.media.available.toLocaleString(locale) + ' ' + t('媒体积分') : '') : ''
  return (
    <button className="account-entry" title={(status.user?.email ?? '') + (note ? ' · ' + note : '')} onClick={open}>
      <span className="account-avatar" data-signed-in>{[...name][0]?.toUpperCase()}</span>
      <span className="account-name">{name}</span>
    </button>
  )
}
