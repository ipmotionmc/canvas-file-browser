import type { BohuGrant } from '@core/bohuAccount'
import { tokenText } from '@core/usage'
import { sizeText } from '@core/works'

/** "+50 万 Token", "+2,000 媒体积分" or "+5 GB 云盘空间", signed. */
export function grantAmount(g: BohuGrant, locale: string, t: (text: string) => string) {
  const sign = g.amount > 0 ? '+' : g.amount < 0 ? '-' : ''
  const size = Math.abs(g.amount)
  if (g.unit === 'space') return sign + sizeText(size * (1 << 20)) + ' ' + t('云盘空间')
  return sign + (g.unit === 'media' ? size.toLocaleString(locale) + ' ' + t('媒体积分') : tokenText(size, locale) + ' Token')
}
