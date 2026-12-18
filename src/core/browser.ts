export type BrowserAction =
  | { type: 'navigate'; url: string }
  | { type: 'show'; x: number; y: number; width: number; height: number }
  | { type: 'ready' | 'stop' | 'hide' | 'close' | 'back' | 'forward' | 'reload' }

export interface BrowserState {
  url: string
  title: string
  back: boolean
  forward: boolean
  loading: boolean
  error: string
}

export function webAddress(value: string): string | null {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}
