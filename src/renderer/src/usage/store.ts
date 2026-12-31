import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { AccountUsage, AccountWindow, UsageReport } from '@core/usage'
import type { Locale } from '@core/preferences'

interface State { report: UsageReport | null; accounts: AccountUsage[]; open: boolean; page: boolean; asking: boolean; asked: boolean; generation: boolean }
export const useUsage = create<State>(() => ({ report: null, accounts: [], open: false, page: false, asking: false, asked: false, generation: true }))

export const loadUsage = () => window.desktop.usage.read().then((report) => useUsage.setState({ report }), () => {})
export async function loadAccounts(fresh = false) {
  useUsage.setState({ asking: true })
  try { useUsage.setState({ accounts: await window.desktop.usage.accounts(fresh) }) } catch { /* What was known stays visible. */ }
  finally { useUsage.setState({ asking: false, asked: true }) }
}
/** Results already made stay counted when the keys are gone. */
export const loadGeneration = () => window.desktop.seeds.capabilities().then((c) => useUsage.setState({ generation: !!(c.image || c.video || c.audio) }), () => {})

/** What to say when no account has a limit to show. */
export function withoutLimits(accounts: AccountUsage[], asked: boolean) {
  if (!accounts.length) return asked ? '还没有连接 Codex 或 Claude Code' : '正在读取账号额度…'
  if (accounts.every((a) => a.state === 'signedOut')) return '还没有登录 Codex 或 Claude Code'
  return accounts.some((a) => a.state === 'api') ? '按 API 用量付费，没有订阅额度' : '暂时读不到账号额度'
}
export const connected = (accounts: AccountUsage[]) => accounts.some((a) => a.state !== 'signedOut')
export const accountText = { none: '没有报告额度', api: '按 API 用量付费', signedOut: '未登录', failed: '暂时读不到额度' } as const
export const showUsage = (page: boolean) => useUsage.setState({ page, open: false })

/** One subscription for the whole window. */
export function UsageFeed() {
  useEffect(() => {
    void loadUsage()
    // The ring needs a first answer. Later ones come with a look or a turn.
    const first = setTimeout(() => void loadAccounts(), 4000)
    const stop = [window.desktop.usage.onChange(() => void loadUsage()), window.desktop.usage.onAccounts((accounts) => useUsage.setState({ accounts }))]
    return () => { clearTimeout(first); for (const off of stop) off() }
  }, [])
  return null
}

/** Days change and limits reset while the window stays open. */
export function useNow() {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export const sourceNames = { codex: 'Codex', claude: 'Claude Code' } as const
export const seriesNames = { ...sourceNames, video: '视频', image: '图片', audio: '音频' } as const
export type Series = keyof typeof seriesNames
export type Day = { day: string } & Record<Series, number>
/** On the 唐伯虎 account Codex uses that account's Token, shown by itself. What stays are plans of one's own. */
export const plans = (accounts: AccountUsage[], signedIn?: boolean) => signedIn ? accounts.filter((a) => a.provider !== 'codex') : accounts
export function windowName({ minutes, model }: Pick<AccountWindow, 'minutes' | 'model'>, locale: Locale) {
  const en = locale === 'en', hour = en ? ' h' : locale === 'zh-TW' ? ' 小時' : ' 小时'
  const name = minutes === 10_080 ? en ? 'Weekly' : locale === 'zh-TW' ? '每週' : '每周' : minutes && minutes % 1440 === 0 ? minutes / 1440 + (en ? ' d' : ' 天') : minutes ? Math.round(minutes / 60) + hour : en ? 'Limit' : locale === 'zh-TW' ? '額度' : '额度'
  return model ? name + ' ' + model : name
}
export const leftText = (left: number, locale: Locale) => locale === 'en' ? left + '% left' : '剩 ' + left + '%'
/** "3 小时前" */
export function agoText(at: number, now: number, locale: Locale) {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000)), say = new Intl.RelativeTimeFormat(locale, { numeric: 'always' })
  if (!minutes) return locale === 'en' ? 'just now' : locale === 'zh-TW' ? '剛剛' : '刚刚'
  return minutes < 60 ? say.format(-minutes, 'minute') : minutes < 1440 ? say.format(-Math.floor(minutes / 60), 'hour') : say.format(-Math.floor(minutes / 1440), 'day')
}
export const clock = (at: number, locale: Locale) => new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
export function resetText(at: number | null, now: number, locale: Locale) {
  if (!at) return ''
  const en = locale === 'en', tw = locale === 'zh-TW', minutes = Math.ceil((at - now) / 60_000)
  if (minutes <= 0) return en ? 'has reset' : '已重置'
  if (minutes < 1440) {
    const h = Math.floor(minutes / 60), m = minutes % 60
    return en ? 'resets in ' + [h && h + ' h', m && m + ' m'].filter(Boolean).join(' ') : [h && h + (tw ? ' 小時' : ' 小时'), m && m + ' 分'].filter(Boolean).join(' ') + (tw ? '後重置' : '后重置')
  }
  const day = minutes < 7 * 1440 ? new Date(at).toLocaleDateString(locale, { weekday: 'short' }) : new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  return en ? 'resets ' + day + ' ' + clock(at, locale) : day + ' ' + clock(at, locale) + ' 重置'
}
