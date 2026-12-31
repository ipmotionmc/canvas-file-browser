import { useEffect, useRef, useState, type RefObject } from 'react'
import type { PluginPage } from '@core/plugins'
import { usePreferences } from '../preferences/store'
import { connectPage, pageFrame, pageLook, saveBlob, type PageLink } from './bridge'
import { installExtension } from './InstallExtension'
import { endSignIn, signIn } from './SignIn'
import { markDirty, pageOwners, usePlugins } from './store'

export interface PageOptions {
  /** Names the page among everything that can have unsaved changes. */
  id: string
  plugin: string
  open(): Promise<PluginPage>
  ui(method: string, args: any[], page: PluginPage): unknown
  opened?(page: PluginPage): void
  ready?(link: PageLink): void
  visible: boolean
}

/** Loads a plugin page into a place and keeps it connected: its look, its events, a new version, whether it still answers. */
export function usePage(place: RefObject<HTMLDivElement | null>, options: PageOptions) {
  const { id, plugin, visible } = options, latest = useRef(options)
  latest.current = options
  const link = useRef<PageLink>(undefined)
  /** Anything else is what went wrong. */
  const [state, setState] = useState<'loading' | 'ready' | 'stuck' | string>('loading')
  const [errors, setErrors] = useState<string[]>([])
  const [attempt, again] = useState(0)
  const [outdated, setOutdated] = useState(false)
  /** Over the whole window, because the page asked for it. */
  const [wide, setWide] = useState(false)
  const reload = () => { markDirty(id, false); setOutdated(false); again((n) => n + 1) }

  useEffect(() => {
    let closed = false, token = '', frame: HTMLIFrameElement | undefined
    pageOwners.set(id, plugin)
    setState('loading')
    setErrors([])
    void latest.current.open().then((page) => {
      if (closed) return void window.desktop.plugins.close(page.token)
      token = page.token
      latest.current.opened?.(page)
      frame = pageFrame(page)
      link.current = connectPage(frame, page, {
        ready: () => { setState('ready'); latest.current.ready?.(link.current!) },
        error: (text) => { void window.desktop.plugins.report(token, text).catch(() => {}); setErrors((list) => list.includes(text) ? list : [...list, text].slice(-20)) },
        ui: (method, args) => method === 'ui.download' ? saveBlob(args[0], args[1]) : method === 'ui.signIn' ? signIn(plugin, page.token, args[0]) : method === 'ui.expand' ? setWide(args[0] && latest.current.visible) : method === 'extensions.install' ? installExtension(plugin, args[0]) : latest.current.ui(method, args, page),
      })
      // A page without bohu.js never connects, but may still show something useful.
      frame.onload = () => setTimeout(() => setState((s) => s === 'loading' ? 'ready' : s), 1500)
      place.current!.append(frame)
    }, (error) => { if (!closed) setState(String(error?.message ?? error).replace(/^.*?Error: /, '')) })
    const events = window.desktop.plugins.onEvent((target, name, value) => { if (target === token) link.current?.send(name, value); else link.current?.pass(target, name, value) })
    const look = usePreferences.subscribe(() => link.current?.send('look', pageLook()))
    const changed = window.desktop.plugins.onChange((keys) => {
      if (!keys.includes(plugin)) return
      if (usePlugins.getState().dirty.has(id)) setOutdated(true); else again((n) => n + 1)
    })
    return () => {
      closed = true
      setWide(false)
      events()
      look()
      changed()
      link.current?.close()
      link.current = undefined
      frame?.remove()
      if (token) { endSignIn(token); void window.desktop.plugins.close(token) }
    }
  }, [plugin, id, attempt])
  useEffect(() => () => markDirty(id, false), [id])

  // The page runs in its own process, so an endless loop there leaves this check, and the application, working.
  useEffect(() => {
    if (!visible || (state !== 'ready' && state !== 'stuck')) return
    const timer = setInterval(() => void link.current?.alive(4000).then((ok) => setState((s) => s === 'ready' || s === 'stuck' ? ok ? 'ready' : 'stuck' : s)), 5000)
    return () => clearInterval(timer)
  }, [visible, state])
  // Something else is shown now, and it must not be covered.
  useEffect(() => { if (!visible) setWide(false) }, [visible])
  useEffect(() => {
    const box = place.current
    if (!wide || !box) return
    // Above everything, without moving the page to another place, which would load it again.
    box.popover = 'manual'
    box.showPopover()
    return () => { if (box.matches(':popover-open')) box.hidePopover(); box.popover = null; link.current?.send('expand', false) }
  }, [wide])
  return { link, wide, shrink: () => setWide(false), state, failed: !['loading', 'ready', 'stuck'].includes(state), errors, dismiss: () => setErrors([]), outdated, reload }
}
