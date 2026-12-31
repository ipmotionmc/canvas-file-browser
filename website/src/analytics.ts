// Visits and download clicks, counted by Google Analytics. The pages never wait for it: the script is asked for
// once a page has finished loading, and where Google is out of reach nothing else changes.
// The numbers to rely on for downloads are the site's own (scripts/release/download-stats.py).

/** Names the website's data stream. Every visitor can see it, so it is not a secret. Empty: nothing is counted. */
export const MEASUREMENT_ID = ''
const HOST = 'www.shinghan.com', FOLDER = '/canvas/'
/** VITE_GA_DEBUG=1 counts on any address, and shows the events in Analytics under Admin → DebugView. */
const debug = import.meta.env?.VITE_GA_DEBUG === '1'

type Page = 'home' | 'download' | 'account' | 'docs'
type Fields = Record<string, unknown>
declare global { interface Window { dataLayer?: unknown[] } }

/** An address without what only this visit knows. The client's sign-in opens the account page with a state,
 * a challenge and the computer's name in the address. */
export function publicAddress(address: string): string {
  let url: URL
  try { url = new URL(address) } catch { return '' }
  if (!/^https?:$/.test(url.protocol)) return ''
  const kept = new URLSearchParams()
  for (const [key, value] of url.searchParams) {
    if (/^utm_(source|medium|campaign|term|content|id)$/.test(key) || key === 'case' && /^recording-[0-9a-f-]{36}$/.test(value)) kept.append(key, value)
  }
  const query = kept.toString()
  return url.origin + url.pathname + (query && '?' + query)
}

/** What Analytics is told about a page. The account page's own title names the person signed in. */
export function visit(page: Page, title: string, address: string, referrer: string): Fields {
  return {
    page_location: publicAddress(address), page_referrer: publicAddress(referrer),
    page_title: page === 'account' ? '我的账户 · 唐伯虎' : title,
  }
}

/** Only the published site is counted: not a copy of it, a development run, or a page shown inside another one. */
export function counted(at: { hostname: string; pathname: string }, framed: boolean) {
  return !framed && at.hostname === HOST && at.pathname.startsWith(FOLDER)
}

let counting = false
// gtag.js only reads the queue when it is given `arguments` objects.
function gtag(..._: unknown[]) { (window.dataLayer ??= []).push(arguments) }

export function countVisit(page: Page) {
  if (counting || !MEASUREMENT_ID || !(debug ? window === window.top : counted(location, window !== window.top))) return
  counting = true
  gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })
  gtag('set', {
    ...visit(page, document.title, location.href, document.referrer),
    // Signals would add advertising data, and send it to an address that mainland China cannot reach.
    allow_google_signals: false, allow_ad_personalization_signals: false,
    cookie_prefix: 'bohu', cookie_path: debug ? '/' : FOLDER,
  })
  gtag('js', new Date())
  gtag('config', MEASUREMENT_ID, debug ? { debug_mode: true } : {})
  const load = () => {
    const script = document.createElement('script')
    script.async = true
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + MEASUREMENT_ID
    document.head.append(script)
  }
  if (document.readyState === 'complete') load()
  else addEventListener('load', load, { once: true })
}

/** A click on an installer. */
export function countDownload(platform: 'mac' | 'windows', version: string) {
  if (counting) gtag('event', 'download_click', { installer_platform: platform, installer_version: version })
}
