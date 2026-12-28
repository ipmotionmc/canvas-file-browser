import type { BohuGrant } from '@core/bohuAccount'
import { tokenText } from '@core/usage'

/** "+50 万 Token" or "+2,000 媒体积分", signed. */
export function grantAmount(g: BohuGrant, locale: string, t: (text: string) => string) {
  const sign = g.amount > 0 ? '+' : g.amount < 0 ? '-' : ''
  const size = Math.abs(g.amount)
  return sign + (g.unit === 'media' ? size.toLocaleString(locale) + ' ' + t('媒体积分') : tokenText(size, locale) + ' Token')
}
