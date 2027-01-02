import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { LoaderCircle, RotateCw, TriangleAlert, X } from 'lucide-react'
import type { PluginStatus } from '@core/plugins'
import type { Entry } from '@core/types'
import { isTextual } from '@core/types'
import { useT } from '../preferences/i18n'
import { jumpToPath } from '../ui/ops'
import { pageAction } from './actions'
import { useUi } from '../ui/store'
import { engine } from '../App'
import { usePreferences } from '../preferences/store'
import { phone } from '../sources/runtime'
import { hiddenPage, pageLook } from './bridge'
import { EntryPluginIcon, forgetLooks } from './look'
import { offerPlugin, pluginView, refreshPlugins, showApp, showPlain, showPlugins, usePlugins } from './store'
import { usePage } from './usePage'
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

/** What is wrong with a page, above it. The same for a page in a tab and one of its own. */
export function PageNotes({ page: { state, errors, outdated, dismiss, reload }, waiting }: { page: ReturnType<typeof usePage>; /** Said instead, where a new version comes by itself. */ waiting?: string }) {
  const tr = useT()
  return <>
    {outdated && <div className="plugin-note" role="status"><TriangleAlert />{waiting ?? tr('插件已更新。保存后重新载入即可使用新版本。')}<button type="button" onClick={reload}>{tr('重新载入')}</button></div>}
    {state === 'stuck' && <div className="plugin-note" role="alert"><TriangleAlert />{tr('插件没有响应，未保存的修改可能丢失。')}<button type="button" onClick={reload}>{tr('重新载入')}</button></div>}
    {!!errors.length && <details className="plugin-note plugin-errors"><summary><TriangleAlert />{tr('插件报告了错误')} · {errors.length}
      <button type="button" aria-label={tr('关闭')} onClick={(event) => { event.preventDefault(); dismiss() }}><X /></button></summary><pre>{errors.join('\n\n')}</pre></details>}
  </>
}
/** Where the page goes, and what shows until it is there. */
export function PagePlace({ place, page: { state, failed, reload }, children }: { place: RefObject<HTMLDivElement | null>; page: ReturnType<typeof usePage>; children?: ReactNode }) {
  const tr = useT()
  return <div className="plugin-frame" ref={place}>
    {state === 'loading' && <div className="plugin-empty"><LoaderCircle className="step-spin" /></div>}
    {failed && <div className="plugin-empty" role="alert"><TriangleAlert /><p>{state}</p><button type="button" onClick={reload}>{tr('重试')}</button>{children}</div>}
  </div>
}

function PluginPage({ entry, visible }: { entry: Entry; visible: boolean }) {
  // Something in the file to point at, such as the row a picture was made from.
  const target = useUi((s) => visible && s.preview?.files[s.preview.index]?.path === entry.path ? s.preview.shotFocus : undefined)
  const focus = useRef(target)
  const tr = useT()
  const plugin = entry.plugin!
  const place = useRef<HTMLDivElement>(null)
  const [bare, setBare] = useState(false)
  const page = usePage(place, {
    id: entry.path, plugin: plugin.key, visible,
    open: () => window.desktop.plugins.open(plugin.key, plugin.view, entry.path),
    opened: (page) => setBare(!!page.bare),
    ready: (link) => { if (focus.current) link.send('focus', focus.current) },
    ui: (method, args, page) => method === 'ui.plain' ? ordinary() : pageAction(entry, page.token, method, args),
  }), { link } = page
  useEffect(() => { focus.current = target; if (target) link.current?.send('focus', target) }, [target])
  // Seeds and pictures beside the file may have changed.
  const folder = useUi((s) => s.refresh)
  useEffect(() => { link.current?.send('folder', null) }, [folder])

  const ordinary = async () => {
    if (!plugin.folder) return showPlain(entry.path, true)
    await window.desktop.plugins.plain(entry.path, true)
    useUi.getState().set({ tabs: useUi.getState().tabs.filter((t) => t.path !== entry.path), preview: null, mode: 'canvas' })
    await engine?.refreshLoaded()
    void jumpToPath(entry.path)
  }
  return <section className="plugin-page" hidden={!visible} aria-label={plugin.name + ' · ' + entry.name}>
    {!bare && page.state !== 'loading' && <header>
      <EntryPluginIcon id={plugin.key} /><strong>{plugin.name}</strong><span title={entry.path}>{entry.name}</span>
      {(plugin.folder || isTextual(entry.fileType) || entry.fileType === 'plugin') &&
        <button type="button" onClick={() => void ordinary()}>{plugin.folder ? tr('作为普通文件夹浏览') : tr('用内置方式查看')}</button>}
      <button type="button" className="plugin-icon" title={tr('重新载入插件')} aria-label={tr('重新载入插件')} onClick={page.reload}><RotateCw /></button>
    </header>}
    <PageNotes page={page} />
    <PagePlace place={place} page={page}><button type="button" onClick={() => showPlugins(plugin.key)}>{tr('管理插件')}</button></PagePlace>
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
      let ready = false, busy = false
      const wrong = (text: string) => { errors.push(text.slice(0, 2000)) }
      // A page that tries something out says when it is at work, and is not cut short then.
      const run = hiddenPage(page, { ready: () => { ready = true; setTimeout(() => { if (!busy) finish() }, 1500) }, error: wrong, inside: wrong, ui: (method, [on]) => { if (method === 'ui.dirty' && busy !== on) { busy = on; if (!on) finish() } return null } })
      const timer = setTimeout(finish, page.page.endsWith('#check') ? 35_000 : 7000)
      let done = false
      function finish() {
        if (done) return
        done = true
        clearTimeout(timer)
        const end = (text: string, over?: number) => { run.close(); void window.desktop.plugins.checked(id, { errors: errors.slice(0, 100), text: text.slice(0, 5000), ready, ...(over && { over }) }).catch(() => {}) }
        void run.link.text(1500).then(async ({ text }) => {
          if (!page.app || !ready) return end(text)
          // The same page once more, as wide as a phone.
          run.frame.style.width = '375px'
          await new Promise((r) => setTimeout(r, 300))
          end(text, (await run.link.text(1500)).over)
        })
      }
    })
    // A conversation works on an item the user can watch.
    const show = window.desktop.plugins.onShow((entry) => useUi.getState().open([entry], 0))
    // A plugin that is written can also be open in a browser, which knows nothing of this window.
    const looks = () => { if (!phone) void window.desktop.plugins.looks({ now: pageLook(), light: pageLook(false), dark: pageLook(true) }).catch(() => {}) }
    looks()
    const look = usePreferences.subscribe(looks)
    // Pages of their own and what runs behind them.
    const know = (status: Record<string, PluginStatus>) => usePlugins.setState({ status })
    void window.desktop.plugins.status().then(know, () => {})
    const status = window.desktop.plugins.onStatus(know), offer = window.desktop.plugins.onOffer(offerPlugin), reveal = window.desktop.plugins.onReveal((key) => showApp(key))
    return () => { changed(); check(); show(); status(); offer(); reveal(); look() }
  }, [])
}
