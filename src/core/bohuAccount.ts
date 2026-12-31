/** The 唐伯虎 account the desktop client is signed in with, as the interface sees it. */
export interface BohuStatus {
  signedIn: boolean
  user?: { id: string; email: string; name: string }
  /**
   * Token counts for the language models, and apart from them the media
   * credits for pictures, videos and audio. Null when the site couldn't read the balance.
   */
  wallet?: {
    granted: number; used: number; remaining: number; expiring?: Expiring | null
    media?: { granted: number; held: number; spent: number; available: number; expiring?: Expiring | null }
  } | null
  /** What published works take up and may take up, in bytes. */
  space?: { used: number; limit: number } | null
  /** preparing: an operator hasn't granted the welcome gift yet. */
  gift?: 'preparing' | 'new' | 'received' | 'disabled' | 'unavailable'
  /** What the account received, newest first, as the website's account center lists it. */
  grants?: BohuGrant[]
  error?: string
  at?: number
}

/** Where the browser has to go. failed: this computer could not open it, so someone has to. */
export interface BohuLogin { url: string; failed: boolean }

/** The soonest part of a balance that expires: what is left of it then is voided. */
export interface Expiring { amount: number; at: number }

export const BOHU_SITE = 'https://www.shinghan.com/canvas/account/'

/** One thing the account received: the welcome gift, a gift, a purchase, a compensation or an adjustment. */
export interface BohuGrant {
  id: string; amount: number; /** Space is counted in megabytes. */ unit: 'token' | 'media' | 'space'; kind: string; title: string
  /** A line from whoever granted it. */
  note?: string
  /** How its card looks, when the site chose; otherwise it follows the kind. */
  style?: GiftStyle
  createdAt: number; expiresAt?: number; expired?: boolean
  /** Seen on the website's account center. */
  read: boolean
}
export const GRANT_KINDS: Record<string, string> = { signup: '新用户礼物', gift: '赠送', purchase: '购买', compensation: '补偿', adjustment: '调整' }

/** The site's grant records, checked: anything malformed is left out rather than shown wrong. */
export function grantsFrom(records: unknown): BohuGrant[] {
  if (!Array.isArray(records)) return []
  return records.flatMap((r): BohuGrant[] => {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !Number.isFinite(r.amount) || !Number.isFinite(r.created_at)) return []
    return [{
      id: r.id, amount: r.amount, unit: r.unit === 'media' || r.unit === 'space' ? r.unit : 'token', kind: typeof r.kind === 'string' ? r.kind : 'gift',
      title: typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 80) : GRANT_KINDS[r.kind] ?? '积分',
      ...(typeof r.note === 'string' && r.note.trim() && { note: r.note.trim().slice(0, 200) }),
      ...(GIFT_STYLES.includes(r.style) && { style: r.style as GiftStyle }),
      createdAt: r.created_at, ...(Number.isFinite(r.expires_at) && { expiresAt: r.expires_at }), ...(r.expired === true && { expired: true }),
      read: r.read_at != null,
    }]
  }).sort((a, b) => b.createdAt - a.createdAt)
}

/** The looks a gift's card can have. */
export const GIFT_STYLES = ['night', 'festive', 'jade', 'ink', 'blossom'] as const
export type GiftStyle = typeof GIFT_STYLES[number]
const STYLE_OF_KIND: Record<string, GiftStyle> = { signup: 'night', gift: 'festive', compensation: 'jade', purchase: 'ink', adjustment: 'blossom' }

/** The card for these gifts: the newest one's chosen look, or the look of its kind. */
export function giftStyle(gifts: Pick<BohuGrant, 'kind' | 'style' | 'createdAt'>[]): GiftStyle {
  const first = [...gifts].sort((a, b) => b.createdAt - a.createdAt)[0]
  return first?.style ?? STYLE_OF_KIND[first?.kind ?? ''] ?? 'night'
}
