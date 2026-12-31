import { useEffect, useState, type FormEvent } from 'react'
import { ExternalLink, Gift, LoaderCircle, LogOut, RotateCw, UserRound } from 'lucide-react'
import { GRANT_KINDS, type BohuGrant } from '@core/bohuAccount'
import { freshGrants, markSeen, useGiftsSeen } from '../account/gifts'
import { grantAmount } from '../account/grantText'
import { tokenText } from '@core/usage'
import { sizeText } from '@core/works'
import { useT } from './i18n'
import { usePreferences } from './store'
import { native } from '../sources/runtime'
import { browserLogin, cancelLogin, loadBohu, logout, passwordLogin, showLogin, useBohu } from '../account/store'
import './welcome.css'

/** Signed in to 唐伯虎, the agents and generation run on the account's own credits. */
export function BohuAccount() {
  return native ? <Card /> : null
}

function Card() {
  const t = useT(), locale = usePreferences((s) => s.locale)
  const { status, waiting, error } = useBohu()
  const [password, showPassword] = useState(false)
  const [email, setEmail] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState<'login' | 'refresh' | 'logout'>()
  useEffect(() => { void loadBohu(true) }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy('login')
    try { await passwordLogin(email, secret); setSecret('') } catch { /* shown from the store */ } finally { setBusy(undefined) }
  }
  async function refresh() { setBusy('refresh'); try { await loadBohu(true) } finally { setBusy(undefined) } }
  async function leave() { setBusy('logout'); try { await logout() } finally { setBusy(undefined) } }

  if (!status) return null
  const w = status.wallet
  return (
    <div className="codex-connection bohu-account">
      <div className="setup-line">
        <div className="setup-symbol">{status.signedIn ? <span className="bohu-initial">{[...(status.user?.name ?? '唐')][0]}</span> : <UserRound />}</div>
        <div className="setup-description">
          <strong>{t('唐伯虎账号')}</strong>
          {status.signedIn ? (
            <div role="status">
              {status.user?.name}{status.user?.email && <small>{status.user.email}</small>}
              <div className="bohu-balance">
                {status.gift === 'preparing' ? <span className="bohu-preparing"><Gift />{t('礼物准备中，审核通过后到账')}</span>
                  : status.gift === 'disabled' ? <span data-warn>{t('账户已暂停使用')}</span>
                  : w ? <>
                    <span><b>{tokenText(w.remaining, locale)}</b> Token {t('可用')} <small>{t('对话')} · {t('累计获得')} {tokenText(w.granted, locale)}</small></span>
                    {w.expiring && <span data-warn>{tokenText(w.expiring.amount, locale)} Token {t('将于')} {new Date(w.expiring.at).toLocaleDateString(locale)} {t('到期')}</span>}
                    {w.media && <span><b>{w.media.available.toLocaleString(locale)}</b> {t('媒体积分可用')} <small>{t('生图、生视频')}{w.media.held > 0 && <> · {t('预扣中')} {w.media.held.toLocaleString(locale)}</>}</small></span>}
                    {status.space && <span data-warn={status.space.used > status.space.limit || undefined}><b>{sizeText(status.space.used)}</b> / {sizeText(status.space.limit)} {t('云盘空间')} <small>{t('分享的作品')}</small></span>}
                    {w.media?.expiring && <span data-warn>{w.media.expiring.amount.toLocaleString(locale)} {t('媒体积分')} {t('将于')} {new Date(w.media.expiring.at).toLocaleDateString(locale)} {t('到期')}</span>}
                  </>
                  : <span>{t('暂时读不到余额')}</span>}
              </div>
            </div>
          ) : <div role="status">{waiting ? <>{t('等待你在浏览器里登录并授权')} <button className="bohu-alt" onClick={showLogin}>{t('查看登录地址')}</button></> : t('登录后，和 AI 模型对话用这个账号的 Token，生图、生视频用媒体积分')}</div>}
          {(status.error || error) && <div className="bohu-error" role="alert">{t(error || status.error!)}</div>}
        </div>
        {status.signedIn ? <>
          <button className="setup-refresh" aria-label={t('刷新')} title={t('刷新')} disabled={!!busy} onClick={() => void refresh()}>
            {busy === 'refresh' ? <LoaderCircle className="setup-spin" /> : <RotateCw />}
          </button>
          <button className="bohu-center" title={t('在浏览器打开官网的账号中心')} onClick={() => void window.desktop.account.openCenter()}>{t('账号中心')}<ExternalLink /></button>
          <button disabled={!!busy} onClick={() => void leave()}><LogOut />{t('退出')}</button>
        </> : waiting
          ? <button onClick={cancelLogin}><LoaderCircle className="setup-spin" />{t('取消')}</button>
          : <button className="bohu-primary" onClick={() => void browserLogin()}>{t('在浏览器中登录')}<ExternalLink /></button>}
      </div>
      {status.signedIn && status.grants && <Grants grants={status.grants} />}
      {!status.signedIn && !waiting && (
        password ? (
          <form className="bohu-form" onSubmit={submit}>
            <input type="email" autoComplete="email" placeholder={t('邮箱')} aria-label={t('邮箱')} value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input type="password" autoComplete="current-password" placeholder={t('密码')} aria-label={t('密码')} value={secret} onChange={(e) => setSecret(e.target.value)} required />
            <button className="setup-confirm" disabled={busy === 'login'}>{busy === 'login' ? <LoaderCircle className="setup-spin" /> : null}{t('登录')}</button>
          </form>
        ) : (
          <div className="bohu-links">
            <button className="bohu-signup" onClick={() => void window.desktop.account.openCenter()}>{t('还没有账号？去官网注册')}<ExternalLink /></button>
            <button className="bohu-alt" onClick={() => showPassword(true)}>{t('用邮箱和密码登录')}</button>
          </div>
        )
      )}
    </div>
  )
}

/** What the account received, as on the website's account center. Shown here counts as seen. */
function Grants({ grants }: { grants: BohuGrant[] }) {
  const t = useT(), locale = usePreferences((s) => s.locale)
  const seen = useGiftsSeen((s) => s.seen)
  const [fresh] = useState(() => new Set(freshGrants(grants, seen).map((g) => g.id)))
  useEffect(() => { markSeen(grants) }, [grants])
  const day = (ms: number) => new Date(ms).toLocaleDateString(locale)
  return (
    <section className="bohu-grants" aria-label={t('获得记录')}>
      <h4>{t('获得记录')}</h4>
      {grants.length === 0 ? <p className="bohu-grants-empty"><Gift />{t('还没有记录。礼物到账后会出现在这里。')}</p> : (
        <ul>
          {grants.slice(0, 20).map((g) => (
            <li key={g.id} data-fresh={fresh.has(g.id) || undefined} data-expired={g.expired || undefined}>
              <span className="bohu-grant-mark"><Gift /></span>
              <div>
                <b>{g.title}{fresh.has(g.id) && <em>{t('新')}</em>}</b>
                <small>{t(GRANT_KINDS[g.kind] ?? '积分')} · {day(g.createdAt)}{g.expiresAt ? ' · ' + (g.expired ? t('已过期') : day(g.expiresAt) + ' ' + t('到期')) : ''}</small>
              </div>
              <strong data-minus={g.amount < 0 || undefined}>{grantAmount(g, locale, t)}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
