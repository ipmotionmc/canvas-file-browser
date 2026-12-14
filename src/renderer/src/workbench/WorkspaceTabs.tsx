import { useT } from '../preferences/i18n'
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronDown, Globe2, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { desktop, host } from '../sources/runtime'
import { toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { FileIcon } from './Directory'

/** The workspace and browser launcher stay reachable when file tabs overflow. */
export function WorkspaceTabs({ root }: { root: Entry }) {
  const tr = useT()
  const tabs = useUi(s => s.tabs)
  const preview = useUi(s => s.preview)
  const browser = useUi(s => s.browser)
  const active = preview?.files[preview.index]
  const browsing = browser === 'visible'
  const { open, set } = useUi.getState()
  const rail = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)

  useLayoutEffect(() => {
    const el = rail.current!
    const measure = () => {
      if (!el.clientWidth) {
        if (el.parentElement?.getClientRects().length) setOverflow(el.childElementCount > 0)
        return
      }
      setOverflow(el.scrollWidth > el.clientWidth + 1)
      // Keep the rail still when the newly selected tab is already visible.
      const tab = el.querySelector('[aria-selected=true]')?.parentElement
      if (!tab) return
      const { left, right } = tab.getBoundingClientRect()
      const rail = el.getBoundingClientRect()
      if (left < rail.left) el.scrollLeft += left - rail.left
      else if (right > rail.right) el.scrollLeft += right - rail.right
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [active?.path, browser, tabs])

  const openBrowser = () => set({ browser: 'visible', preview: null, pathEditing: null })
  const showTabs = async (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    try {
      const choice = await host.popupMenu([
        ...(browser !== 'closed' ? [{ id: 'browser', label: tr('浏览器') }] : []),
        ...tabs.map((t, i) => ({ id: String(i), label: t.name + (active?.path === t.path ? '  ✓' : '') })),
      ], Math.round(rect.left), Math.round(rect.bottom + 4))
      const state = useUi.getState()
      if (choice === null || state.root?.path !== root.path) return
      if (choice === 'browser') return openBrowser()
      const match = state.tabs.find(t => t.path === tabs[Number(choice)]?.path)
      if (match) open([match], 0)
    } catch { toast('无法打开标签列表，请重试', { kind: 'bad' }) }
  }

  return <>
    <div className="wb-tabs" role="tablist" aria-label={tr('已打开的预览')}>
      <div className="wb-file-tabs" ref={rail}>
        {desktop && browser !== 'closed' && (
          <div className="wb-tab">
            <button role="tab" aria-selected={browsing} onClick={openBrowser}><Globe2 /><span>{tr('浏览器')}</span></button>
            <button title={tr('关闭浏览器')} onClick={() => set({ browser: 'closed' })}><X /></button>
          </div>
        )}
        {tabs.map(t => (
          <div key={t.path} className="wb-tab">
            <button role="tab" aria-selected={active?.path === t.path} aria-label={t.name} title={t.path} onClick={() => open([t], 0)}>
              <FileIcon entry={t} /><span>{t.name}</span>
            </button>
            <button title={tr('关闭') + ' ' + t.name} onClick={() => set({
              tabs: tabs.filter(f => f.path !== t.path), ...(active?.path === t.path ? { preview: null } : {}),
            })}><X /></button>
          </div>
        ))}
      </div>
    </div>
    {overflow && <button className="tab-picker" title={tr('所有打开的标签页')} aria-haspopup="menu" onClick={showTabs}><ChevronDown /></button>}
    {desktop && browser === 'closed' && (
      <button className="browser-add" title={tr('新建浏览器标签')} onClick={openBrowser}><Globe2 /></button>
    )}
  </>
}
