import { useEffect } from 'react'
import { create } from 'zustand'
import { mediaPrice, type MediaWork } from '@core/mediaPrice'
import type { MediaKind } from '@core/mediaModels'
import type { MediaCapabilities } from '@core/referenceVideo'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { seedHost } from '../sources/runtime'

/** Kept between panels, so a price does not come in late every time one opens. */
const useCaps = create<{ caps?: MediaCapabilities }>(() => ({}))
export function useCapabilities() {
  useEffect(() => {
    const refresh = () => { void seedHost.capabilities().then((caps) => useCaps.setState({ caps })).catch(() => {}) }
    refresh()
    return window.desktop?.mediaSettings?.listen(refresh)
  }, [])
  return useCaps((s) => s.caps)
}

/** What making it costs now. Nothing where the service names no price, as with somebody's own keys. */
export function Price({ kind, work }: { kind: MediaKind; work: MediaWork }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), price = mediaPrice(useCapabilities()?.prices, kind, work)
  if (!price) return null
  const { rate, per, total } = price, credits = (n: number) => n.toLocaleString(locale) + ' ' + tr('积分')
  const unit = credits(rate) + '/' + tr({ picture: '张', second: '秒', minute: '分钟' }[per])
  const text = total === undefined ? unit : credits(total)
  const why = per === 'second' && total !== undefined ? unit + ' × ' + work.seconds + ' ' + tr('秒') : total === undefined ? tr('按成品的实际时长计算') : unit
  return <span className="gen-price" title={tr('生成一次的价格') + ' · ' + why}>{text}</span>
}
