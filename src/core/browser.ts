/** A plugin that is written, on this computer. Its page must not carry anything to another address by going there. */
export const leavesPlugin = (from: string, to: string) => { const at = /^(http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{24}\/)/.exec(from)?.[1]; return !!at && !to.startsWith(at) }
/** That address shows a frame around the plugin, for browsers without the guard above. This one goes to the plugin itself, where its text and buttons are. */
export const pluginAddress = (url: string) => url.replace(/^(http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{24}\/)(?=$|[?#])/, '$1page/')
export type BrowserAction =
  | { type: 'navigate'; url: string }
  | { type: 'show'; x: number; y: number; width: number; height: number }
  | { type: 'ready' | 'stop' | 'hide' | 'close' | 'back' | 'forward' | 'reload' }
  | { type: 'newTab' }
  /** The name and color of the agent's pointer, in the language and theme of the interface. */
  | { type: 'pointer'; name: string; color: string }
  | { type: 'selectTab' | 'closeTab'; tab: number }
  /** The user takes the page from the agent, or gives it back. */
  | { type: 'takeOver' | 'handBack' }
  | { type: 'cancelDownload' | 'dismissDownload'; id: number }

export interface BrowserTabState {
  id: number
  title: string
  url: string
  loading: boolean
  /** The agent is working in this tab. */
  agent?: boolean
}

export interface BrowserDownload {
  id: number
  name: string
  received: number
  total: number
  state: 'running' | 'completed' | 'failed'
  file?: { path: string; name: string }
  error?: string
}

export interface BrowserState {
  url: string
  title: string
  back: boolean
  forward: boolean
  loading: boolean
  error: string
  active: number | null
  tabs: BrowserTabState[]
  downloads: BrowserDownload[]
  control: 'agent' | 'user' | null
}

export interface PointerLook { name: string; color: string }

export function webAddress(value: string): string | null {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

/** What somebody typed or pasted: an address with or without its beginning, or a text to share with a link in it. */
export function typedAddress(input: string): string | null {
  const value = input.trim(), link = /(?:^|[\s\u0080-\uffff])(https?:\/\/[^\s\u3000-\u303f\uff00-\uffef"'<>]+)/i.exec(value)?.[1]
  if (!/\s/.test(value) && /^https?:/i.test(value)) return webAddress(value)
  if (link) return webAddress(link)
  if (!value || /\s/.test(value)) return null
  // A port looks like the rest of an address that begins with a name of its own, such as mailto:
  if (/^[a-z][\w+.-]*:(?!\d+(?:[/?#]|$))/i.test(value)) return null
  return webAddress((/^(localhost|127\.|\[::1\]|[\w-]+\.localhost)/i.test(value) ? 'http://' : 'https://') + value)
}
