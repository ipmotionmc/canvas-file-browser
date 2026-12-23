/** The 唐伯虎 account the desktop client is signed in with, as the interface sees it. */
export interface BohuStatus {
  signedIn: boolean
  user?: { id: string; email: string; name: string }
  /**
   * Token counts for the language models, and apart from them the media
   * credits for pictures, videos and audio. Null when the site couldn't read the balance.
   */
  wallet?: { granted: number; used: number; remaining: number; media?: { granted: number; held: number; spent: number; available: number } } | null
  /** preparing: an operator hasn't granted the welcome gift yet. */
  gift?: 'preparing' | 'new' | 'received' | 'disabled' | 'unavailable'
  error?: string
  at?: number
}

/** Where the browser has to go. failed: this computer could not open it, so someone has to. */
export interface BohuLogin { url: string; failed: boolean }

export const BOHU_SITE = 'https://www.shinghan.com/canvas/account/'
