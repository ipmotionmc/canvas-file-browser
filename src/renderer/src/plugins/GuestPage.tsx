import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { LoaderCircle, Puzzle, TriangleAlert, WifiOff } from 'lucide-react'
import type { SharedPlugin } from '@core/phone'
import '../styles.css'
import '../preferences/theme.css'
import { useT } from '../preferences/i18n'
import { installPreferences, usePreferences } from '../preferences/store'
import { phone } from '../sources/runtime'
import { connectPage, pageFrame, pageLook, saveBlob } from './bridge'
import './guest.css'

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^.*?Error: /, '')

/** One plugin, over the whole window. What it asks a window for is answered here, as far as a browser can. */
function Shared({ plugin, say }: { plugin: SharedPlugin; say: (text: string, bad?: boolean) => void }) {
  const tr = useT(), place = useRef<HTMLDivElement>(null), [state, setState] = useState<'loading' | 'ready' | string>('loading'), [attempt, again] = useState(0)
  useEffect(() => {
    const api = window.desktop.plugins
    let closed = false, token = '', dirty = false, end = () => {}
    setState('loading')
    void api.openApp(plugin.key, phone).then((page) => {
      if (closed) return void api.close(page.token)
      token = page.token
      const frame = pageFrame(page), link = connectPage(frame, page, {
        ready: () => setState('ready'),
        error: (text) => void api.report(token, text).catch(() => {}),
        ui: async (method, [value, kind]) => {
          switch (method) {
            case 'ui.toast': return say(value, kind === 'bad')
            case 'ui.dirty': dirty = value; return
            case 'ui.copy': return window.desktop.copyText(value)
            case 'ui.browse':
              // An address can carry content out, so this is as much as using the network.
              if (!page.online) throw Error('插件没有访问网络的权限')
              return void window.open(value, '_blank', 'noopener')
            case 'ui.download': return saveBlob(value, kind)
            case 'ui.export': {
              const response = await fetch(page.base + 'file/' + String(value).split('/').map(encodeURIComponent).join('/'))
              if (!response.ok) throw Error('找不到文件')
              return saveBlob(await response.blob(), String(value).split('/').at(-1)!)
            }
            // Where the data lies was chosen at the computer.
            case 'plugins.use': return api.call(token, method, [value])
            case 'extensions.install': throw Error('请在电脑上的唐伯虎里安装')
            case 'extensions.write': throw Error('请在电脑上的唐伯虎里操作')
            case 'ui.signIn': throw Error('请在电脑上的唐伯虎里登录')
          }
        },
      })
      frame.onload = () => setTimeout(() => setState((s) => s === 'loading' ? 'ready' : s), 1500)
      place.current!.append(frame)
      const events = api.onEvent((target, name, value) => { if (target === token) link.send(name, value); else link.pass(target, name, value) }), look = usePreferences.subscribe(() => link.send('look', pageLook()))
      const changed = api.onChange((keys) => { if (keys.includes(plugin.key) && (!dirty && !link.busy() || confirm(tr('插件已更新，重新载入会丢失没有保存的修改。现在载入吗？')))) again((n) => n + 1) })
      end = () => { events(); look(); changed(); link.close(); frame.remove() }
    }, (error) => { if (!closed) setState(words(error)) })
    const leave = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault() }
    window.addEventListener('beforeunload', leave)
    return () => { closed = true; window.removeEventListener('beforeunload', leave); end(); if (token) void api.close(token).catch(() => {}) }
  }, [plugin.key, attempt])
  return <div className="guest-page" ref={place}>
    {state === 'loading' && <div className="guest-empty"><LoaderCircle className="guest-spin" /></div>}
    {state !== 'loading' && state !== 'ready' && <div className="guest-empty" role="alert"><TriangleAlert /><p>{state}</p><button type="button" onClick={() => again((n) => n + 1)}>{tr('重试')}</button></div>}
  </div>
}

function Guest() {
  const tr = useT(), [list, setList] = useState<SharedPlugin[]>(), [at, choose] = useState<string>(), [note, setNote] = useState<{ text: string; bad?: boolean }>(), [online, setOnline] = useState(true), [over, setOver] = useState(false)
  useEffect(() => { void window.desktop.plugins.shared().then(setList, () => setList([])) }, [])
  useEffect(() => { const on = (event: Event) => setOnline((event as CustomEvent<boolean>).detail); window.addEventListener('bohu:online', on); return () => window.removeEventListener('bohu:online', on) }, [])
  useEffect(() => { const end = () => setOver(true); window.addEventListener('bohu:over', end); return () => window.removeEventListener('bohu:over', end) }, [])
  useEffect(() => { if (note) { const timer = setTimeout(() => setNote(undefined), 3500); return () => clearTimeout(timer) } }, [note])
  const noted = useRef<HTMLDivElement>(null)
  // A page of a plugin can be over the window, and what is said then has to be above it.
  useEffect(() => { if (note && noted.current && document.querySelector('.plugin-dialog[open]')) { noted.current.popover = 'manual'; noted.current.showPopover() } }, [note])
  const plugin = list?.find((p) => p.key === at) ?? list?.[0]
  useEffect(() => { if (plugin) document.title = plugin.name }, [plugin?.name])
  if (over) return <div className="guest-empty" role="status"><Puzzle /><h1>{tr('分享已停止')}</h1><p>{tr('已经保存的内容不受影响。主人重新打开分享后，这个页面会自动恢复。')}</p></div>
  if (!list) return <div className="guest-empty"><LoaderCircle className="guest-spin" /></div>
  if (!plugin) return <div className="guest-empty"><Puzzle /><h1>{tr('现在没有可以打开的内容')}</h1><p>{tr('分享已经停止。主人重新打开后，刷新这个页面就能进入。')}</p><button type="button" onClick={() => location.reload()}>{tr('刷新')}</button></div>
  return <>
    {list.length > 1 && <nav className="guest-tabs">{list.map((p) => <button key={p.key} type="button" aria-current={p === plugin ? 'page' : undefined} style={{ '--tint': p.color } as CSSProperties} onClick={() => choose(p.key)}>{p.name}</button>)}</nav>}
    <Shared key={plugin.key} plugin={plugin} say={(text, bad) => setNote({ text, bad })} />
    {!online && <div className="guest-note" role="status"><WifiOff />{tr('连不上主人的电脑，正在重试…')}</div>}
    {online && note && <div ref={noted} key={note.text} className="guest-note" data-bad={note.bad || undefined} role="status">{note.text}</div>}
  </>
}

installPreferences()
// The dialogs of the application take their colours from it.
document.body.classList.add('wb')
createRoot(document.getElementById('root')!).render(<Guest />)
