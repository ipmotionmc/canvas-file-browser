import { useEffect, useRef, useState } from 'react'
import type { BohuLogin } from '@core/bohuAccount'
import type { PluginSignIn } from '@core/plugins'
import { BrowserLogin } from '../account/LoginDialog'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { native, phone } from '../sources/runtime'
import { asked } from './asked'
import { pluginName, usePlugins } from './store'

interface Request { url: string; state: string }
/** Waits until the browser is back. Afterwards the plugin goes on by itself. */
function SignIn({ plugin, token, request, gone, done }: { plugin: string; token: string; request: Request; /** The page that asked is no longer there. */ gone: AbortSignal; done: (answer: PluginSignIn | null) => void }) {
  const t = useT(), locale = usePreferences((s) => s.locale), info = usePlugins((s) => s.list.find((p) => p.key === plugin)), [link, setLink] = useState<BohuLogin | null>(null), [error, fail] = useState('')
  const over = useRef(false)
  const end = (answer: PluginSignIn | null) => { if (over.current) return; over.current = true; done(answer) }
  const start = () => {
    fail('')
    setLink(null)
    void window.desktop.plugins.signIn(token, request).then(end, (error) => { if (!over.current) fail((error instanceof Error ? error.message : String(error)).replace(/^.*?Error: /, '')) })
  }
  useEffect(() => {
    const off = window.desktop.plugins.onBrowser((from, link) => { if (from === token) setLink(link) })
    start()
    const leave = () => end(null)
    gone.addEventListener('abort', leave)
    return () => { off(); gone.removeEventListener('abort', leave) }
  }, [])
  const cancel = () => { end(null); void window.desktop.plugins.cancelSignIn(token) }
  return <BrowserLogin title={t('在浏览器中登录「{name}」').replace('{name}', info ? pluginName(info, locale) : '')} link={link} error={error} cancel={cancel} again={() => void window.desktop.plugins.signInAgain(token)} retry={start} />
}

const waiting = new Map<string, AbortController>()
/** Closes the dialog of a page that is gone. Its answer would reach nobody. */
export const endSignIn = (token: string) => waiting.get(token)?.abort()
/** What a page gets for `bohu.ui.signIn`. Null when the user thought better of it. */
export function signIn(plugin: string, token: string, request: Request) {
  if (!native || phone) throw Error('请在电脑上的唐伯虎里登录')
  if (waiting.has(token)) throw Error('已经在等待浏览器登录')
  const gone = new AbortController()
  waiting.set(token, gone)
  return asked<PluginSignIn | null>((done) => <SignIn plugin={plugin} token={token} request={request} gone={gone.signal} done={done} />).finally(() => waiting.delete(token))
}
