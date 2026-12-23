import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, RotateCw, TriangleAlert, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { isTextual } from '@core/types'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { jumpToPath } from '../ui/ops'
import { pageAction } from './actions'
import { useUi } from '../ui/store'
import { engine } from '../App'
import { connectPage, hiddenPage, pageFrame, pageTheme, type PageLink } from './bridge'
import { EntryPluginIcon, forgetLooks } from './look'
import { markDirty, pluginView, refreshPlugins, showPlain, showPlugins, usePlugins } from './store'
import './plugins.css'

/** Kept alive in the background, so switching tabs does not lose an edit or stop playback setup. */
const ALIVE = 6

/** Plugin pages for the open tabs. Only the active one is visible. */
export function PluginLayer({ active }: { active?: Entry }) {
  const tabs = useUi((s) => s.tabs)
  const { plain, dirty } = usePlugins()
  const recent = useRef<string[]>([])
  const shown = pluginView(active, plain) && active
  if (shown) recent.current = [shown.path, ...recent.current.filter((p) => p !== shown.path)]
  const keep = new Set(recent.current.slice(0, ALIVE))
  const pages = tabs.filter((t) => pluginView(t, plain) && (keep.has(t.path) || dirty.has(t.path)))
  if (shown && !pages.some((t) => t.path === shown.path)) pages.push(shown)
  return <>{pages.map((entry) => <PluginPage key={entry.path + '\n' + entry.plugin!.key + '\n' + entry.plugin!.view} entry={entry} visible={entry === shown || entry.path === shown?.path} />)}</>
}

function PluginPage({ entry, visible }: { entry: Entry; visible: boolean }) {
  const link = useRef<PageLink>(undefined)
  // Something in the file to point at, such as the row a picture was made from.
  const target = useUi((s) => visible && s.preview?.files[s.preview.index]?.path === entry.path ? s.preview.shotFocus : undefined)
  const focus = useRef(target)
  useEffect(() => { focus.current = target; if (target) link.current?.send('focus', target) }, [target])
  const tr = useT()
  const plugin = entry.plugin!
  const place = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'stuck' | string>('loading')
  const [errors, setErrors] = useState<string[]>([])
  const [attempt, again] = useState(0)
  const [outdated, setOutdated] = useState(false)
  const [bare, setBare] = useState(false)
  // Seeds and pictures beside the file may have changed.
  const folder = useUi((s) => s.refresh)
  useEffect(() => { link.current?.send('folder', null) }, [folder])
  const reload = () => { markDirty(entry.path, false); setOutdated(false); again((n) => n + 1) }

  useEffect(() => {
    let closed = false, token = '', frame: HTMLIFrameElement | undefined
    setState('loading')
    setErrors([])
    void window.desktop.plugins.open(plugin.key, plugin.view, entry.path).then((page) => {
      if (closed) return void window.desktop.plugins.close(page.token)
      token = page.token
      setBare(!!page.bare)
      frame = pageFrame(page)
      link.current = connectPage(frame, page, {
        ready: () => { setState('ready'); if (focus.current) link.current?.send('focus', focus.current) },
        error: (text) => setErrors((list) => list.includes(text) ? list : [...list, text].slice(-20)),
        ui: (method, args) => method === 'ui.plain' ? ordinary() : pageAction(entry, page.token, method, args),
      })
      // A page without bohu.js never connects, but may still show something useful.
      frame.onload = () => setTimeout(() => setState((s) => s === 'loading' ? 'ready' : s), 1500)
      place.current!.append(frame)
    }, (error) => { if (!closed) setState(String(error?.message ?? error).replace(/^.*?Error: /, '')) })
    const events = window.desktop.plugins.onEvent((target, name, value) => { if (target === token) link.current?.send(name, value) })
    const theme = usePreferences.subscribe(() => link.current?.send('theme', pageTheme()))
    const changed = window.desktop.plugins.onChange((keys) => {
      if (!keys.includes(plugin.key)) return
      if (usePlugins.getState().dirty.has(entry.path)) setOutdated(true); else again((n) => n + 1)
    })
    return () => {
      closed = true
      events()
      theme()
      changed()
      link.current?.close()
      link.current = undefined
      frame?.remove()
      if (token) void window.desktop.plugins.close(token)
    }
  }, [plugin.key, plugin.view, entry.path, attempt])
  useEffect(() => () => markDirty(entry.path, false), [entry.path])

  // The page runs in its own process, so an endless loop there leaves this check, and the application, working.
  useEffect(() => {
    if (!visible || (state !== 'ready' && state !== 'stuck')) return
    const timer = setInterval(() => void link.current?.alive(4000).then((ok) => setState((s) => s === 'ready' || s === 'stuck' ? ok ? 'ready' : 'stuck' : s)), 5000)
    return () => clearInterval(timer)
  }, [visible, state])

  const ordinary = async () => {
    if (!plugin.folder) return showPlain(entry.path, true)
    await window.desktop.plugins.plain(entry.path, true)
    useUi.getState().set({ tabs: useUi.getState().tabs.filter((t) => t.path !== entry.path), preview: null, mode: 'canvas' })
    await engine?.refreshLoaded()
    void jumpToPath(entry.path)
  }
  const failed = !['loading', 'ready', 'stuck'].includes(state)
  return <section className="plugin-page" hidden={!visible} aria-label={plugin.name + ' · ' + entry.name}>
    {!bare && state !== 'loading' && <header>
      <EntryPluginIcon id={plugin.key} /><strong>{plugin.name}</strong><span title={entry.path}>{entry.name}</span>
      {(plugin.folder || isTextual(entry.fileType) || entry.fileType === 'plugin') &&
        <button type="button" onClick={() => void ordinary()}>{plugin.folder ? tr('作为普通文件夹浏览') : tr('用内置方式查看')}</button>}
      <button type="button" className="plugin-icon" title={tr('重新载入插件')} aria-label={tr('重新载入插件')} onClick={reload}><RotateCw /></button>
    </header>}
    {outdated && <div className="plugin-note" role="status"><TriangleAlert />{tr('插件已更新。保存后重新载入即可使用新版本。')}<button type="button" onClick={reload}>{tr('重新载入')}</button></div>}
    {state === 'stuck' && <div className="plugin-note" role="alert"><TriangleAlert />{tr('插件没有响应，未保存的修改可能丢失。')}<button type="button" onClick={reload}>{tr('重新载入')}</button></div>}
    {!!errors.length && <details className="plugin-note plugin-errors"><summary><TriangleAlert />{tr('插件报告了错误')} · {errors.length}
      <button type="button" aria-label={tr('关闭')} onClick={(event) => { event.preventDefault(); setErrors([]) }}><X /></button></summary><pre>{errors.join('\n\n')}</pre></details>}
    <div className="plugin-frame" ref={place}>
      {state === 'loading' && <div className="plugin-empty"><LoaderCircle className="step-spin" /></div>}
      {failed && <div className="plugin-empty" role="alert"><TriangleAlert /><p>{state}</p><button type="button" onClick={reload}>{tr('重试')}</button>
        <button type="button" onClick={showPlugins}>{tr('管理插件')}</button></div>}
    </div>
  </section>
}

/** Keeps the lists current and runs pages for the plugin_check tool. */
export function usePluginHost() {
  useEffect(() => {
    void refreshPlugins().catch(() => {})
    const changed = window.desktop.plugins.onChange((keys) => {
      forgetLooks(keys)
      void refreshPlugins().catch(() => {})
      void engine?.refreshLoaded()
      useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
    })
    const check = window.desktop.plugins.onCheck((id, page) => {
      const errors: string[] = []
      let ready = false
      const run = hiddenPage(page, { ready: () => { ready = true; setTimeout(finish, 1500) }, error: (text) => { errors.push(text.slice(0, 2000)) }, ui: () => null })
      const timer = setTimeout(finish, 7000)
      let done = false
      function finish() {
        if (done) return
        done = true
        clearTimeout(timer)
        const end = (text: string) => { run.close(); void window.desktop.plugins.checked(id, { errors: errors.slice(0, 100), text: text.slice(0, 5000), ready }).catch(() => {}) }
        void run.link.text(1500).then(end)
      }
    })
    // A conversation works on an item the user can watch.
    const show = window.desktop.plugins.onShow((entry) => useUi.getState().open([entry], 0))
    return () => { changed(); check(); show() }
  }, [])
}
