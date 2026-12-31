// The site's own backend (services/site). It holds the quota center's app
// secret; the browser only sees this user's balance and gifts.
import { sizeText } from '../../src/core/works'

export const API = '/canvas/api'
export const ACCOUNT_PAGE = '/canvas/account/'

export type GiftState = 'preparing' | 'new' | 'received' | 'disabled' | 'unavailable'
export interface Grant { id: string; amount: number; unit?: 'token' | 'media' | 'space'; kind: string; title: string; note: string; created_at: number; read_at: number | null; expires_at?: number | null; expired?: boolean }
export interface Expiring { amount: number; at: number }
export interface Me {
  user: { id: string; email: string; name: string; created_at: number }
  /** May open the admin page. */
  admin?: boolean
  /** Tokens for the language models; media credits for pictures, videos and audio, counted apart. */
  wallet: { granted: number; used: number; remaining: number; expiring?: Expiring | null; media?: { granted: number; held: number; spent: number; available: number; expiring?: Expiring | null } } | null
  /** What published works take up and may take up, in bytes. null where nothing can be published. */
  space?: { used: number; limit: number } | null
  gift: { state: GiftState; unread: Grant[] }
  records: Grant[]
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(API + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Requested-With': 'bohu-site' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, '网络异常，请检查网络后重试')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? '服务暂时不可用，请稍后再试')
  return data as T
}

/** 20000000 → "2000 万", 135000000 → "1.35 亿". */
export function tokens(n: number) {
  const trim = (x: number, d: number) => x.toFixed(d).replace(/\.?0+$/, '')
  if (Math.abs(n) >= 1e8) return trim(n / 1e8, 2) + ' 亿'
  if (Math.abs(n) >= 1e4) return trim(n / 1e4, Math.abs(n) >= 1e6 ? 1 : 2) + ' 万'
  return n.toLocaleString('zh-CN')
}

/** What a gift gives, in its own unit. Space is granted in megabytes. */
export const given = (n: number, unit: Grant['unit']): [amount: string, name: string] => unit === 'media' ? [n.toLocaleString('zh-CN'), '媒体积分']
  : unit === 'space' ? [(n < 0 ? '-' : '') + sizeText(Math.abs(n) * (1 << 20)), '云盘空间'] : [tokens(n), 'Token']

export const initial = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '我'
