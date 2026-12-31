import { AUTO_DURATION, type MediaKind } from './mediaModels'

/** In media credits, by model: a picture by its size, a second of video by its resolution, a minute of audio as "text", or "video" with a clip to go by. */
export type MediaPrices = Record<string, Record<string, number>>
/** What the price of a generation depends on. */
export interface MediaWork { model: string; size: string; seconds?: number }
export interface MediaPrice { rate: number; per: 'picture' | 'second' | 'minute'; /** Known before it is made only when the length is. */ total?: number }

export function mediaPrice(prices: MediaPrices | undefined, kind: MediaKind, { model, size, seconds }: MediaWork): MediaPrice | undefined {
  const rates = prices && Object.hasOwn(prices, model) ? prices[model] : undefined
  const rate = rates && Object.hasOwn(rates, size) ? rates[size] : undefined
  if (rate === undefined || !(rate >= 0)) return
  if (kind === 'image') return { rate, per: 'picture', total: rate }
  if (kind === 'audio') return { rate, per: 'minute' }
  return { rate, per: 'second', ...(seconds && seconds !== AUTO_DURATION && seconds > 0 && { total: rate * seconds }) }
}

/** What several jobs cost together: exact when every job's price and length are known, else the rate they are charged at,
 * and nothing where the service names no price. */
export function groupCost(prices: MediaPrices | undefined, group: { kind: MediaKind; works: MediaWork[] }): { total: number } | { rate: number; per: MediaPrice['per'] } | undefined {
  let total = 0
  for (const work of group.works) {
    const price = mediaPrice(prices, group.kind, work)
    if (!price) return undefined
    if (price.total === undefined) return { rate: price.rate, per: price.per }
    total += price.total
  }
  return { total }
}
