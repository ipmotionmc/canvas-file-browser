import { useEffect } from 'react'
import { LoaderCircle, UserRound } from 'lucide-react'
import { tokenText } from '@core/usage'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { browserLogin, loadBohu, showLogin, useBohu } from './store'
import { freshGrants, toAnnounce, useGiftsSeen } from './gifts'
import { grantAmount } from './grantText'
import { toast } from '../ui/ops'
import './account.css'

/** The sidebar's account, in the footer row: who is signed in, or a way to sign in through the website. */
export function AccountEntry({ open }: { open: () => void }) {
  const t = useT(), locale = usePreferences((s) => s.locale)
  const { status, waiting } = useBohu()
  const seen = useGiftsSeen(s => s.seen)
  useEffect(() => { void loadBohu() }, [])
  const fresh = status?.signedIn ? freshGrants(status.grants, seen) : []
  // A gift that just arrived is announced once; the dot stays until its list is opened. Opening a project
  // clears toasts, so the announcement waits for startup to settle.
  const ids = fresh.map(g => g.id).join()
  useEffect(() => {
    if (!ids) return
    const timer = setTimeout(() => {
      const gifts = toAnnounce(fresh)
      if (gifts.length === 1) toast(t('收到礼物') + '：' + gifts[0].title + ' ' + grantAmount(gifts[0], locale, t))
      else if (gifts.length > 1) toast(t('收到 {n} 份礼物').replace('{n}', String(gifts.length)) + '：' + gifts.map(g => g.title).join('、'))
    }, 2500)
    return () => clearTimeout(timer)
  }, [ids])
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
    <button className="account-entry" title={(status.user?.email ?? '') + (note ? ' · ' + note : '') + (fresh.length ? ' · ' + t('有新礼物') : '')} aria-label={name + (fresh.length ? ' · ' + t('有新礼物') : '')} onClick={open}>
      <span className="account-avatar" data-signed-in data-gift={fresh.length > 0 || undefined}>{[...name][0]?.toUpperCase()}</span>
      <span className="account-name">{name}</span>
    </button>
  )
}
