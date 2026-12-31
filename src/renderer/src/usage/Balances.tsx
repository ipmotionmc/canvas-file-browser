import { Gift } from 'lucide-react'
import type { BohuStatus } from '@core/bohuAccount'
import { sizeText } from '@core/works'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'

/** A share of a whole, never drawn as nothing when there is something. */
export const share = (part: number, whole: number) => whole > 0 ? Math.max(part > 0 ? 1 : 0, Math.min(100, Math.floor(part / whole * 100))) : 0

export function Meter({ value, label, low }: { value: number; label: string; low?: boolean }) {
  return <div className="usage-meter" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} data-low={low || undefined}><i style={{ width: value + '%' }} /></div>
}

export function useDay() {
  const locale = usePreferences((s) => s.locale)
  return (ms: number) => new Date(ms).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}
/** "2,000 万将于 1月10日到期" */
export function useExpiry() {
  const tr = useT(), en = usePreferences((s) => s.locale) === 'en', day = useDay()
  return (amount: string, at: number) => en ? `${amount} expires ${day(at)}` : `${amount} ${tr('将于')} ${day(at)} ${tr('到期')}`
}

/** Media credits and the space for shared works, of the 唐伯虎 account. */
export function Balances({ status, works }: { status: BohuStatus; works?: () => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), expiry = useExpiry()
  const media = status.wallet?.media, space = status.space, number = (n: number) => n.toLocaleString(locale)
  const taken = space ? share(space.used, space.limit) : 0, left = media ? share(media.available, media.granted) : 0
  return <>
    {media && <section className="usage-balance">
      <h3>{tr('媒体积分')}<small>{tr('生图、生视频')}</small></h3>
      <strong>{number(media.available)}</strong>
      <Meter value={left} label={tr('媒体积分') + ' ' + tr('剩余')} low={media.granted > 0 && left < 20} />
      <p>{tr('已用')} {number(media.spent)}{media.held > 0 && <> · {tr('预扣中')} {number(media.held)}</>}{media.expiring && <em>{expiry(number(media.expiring.amount), media.expiring.at)}</em>}</p>
    </section>}
    {space && <section className="usage-balance">
      <h3>{tr('云盘空间')}<small>{tr('分享的作品')}</small></h3>
      <strong>{sizeText(space.used)}<small> / {sizeText(space.limit)}</small></strong>
      <Meter value={taken} label={tr('云盘空间') + ' ' + tr('已用')} low={taken > 90} />
      <p>{space.used > space.limit ? <em>{tr('已超出上限，删除一些作品后才能再发布')}</em> : <>{tr('还剩')} {sizeText(space.limit - space.used)}</>}{works && <button onClick={works}>{tr('我的作品')}</button>}</p>
    </section>}
  </>
}

/** Why there is no balance to show. */
export function NoBalance({ status }: { status: BohuStatus }) {
  const tr = useT()
  return <>{status.gift === 'preparing' ? <><Gift />{tr('礼物准备中，审核通过后到账')}</> : status.gift === 'disabled' ? tr('账户已暂停使用') : tr('暂时读不到余额')}</>
}
