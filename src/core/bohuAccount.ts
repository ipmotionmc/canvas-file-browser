/** The 唐伯虎 account the desktop client is signed in with, as the interface sees it. */
export interface BohuStatus {
  signedIn: boolean
  user?: { id: string; email: string; name: string }
  /** Token counts. Null when the site couldn't read the balance. */
  wallet?: { granted: number; used: number; remaining: number } | null
  /** preparing: an operator hasn't granted the welcome gift yet. */
  gift?: 'preparing' | 'new' | 'received' | 'disabled' | 'unavailable'
  error?: string
  at?: number
}

export const BOHU_SITE = 'https://www.shinghan.com/canvas/account/'
