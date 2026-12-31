import { nodeTitle } from '@core/seed'
import { useT } from '../preferences/i18n'
import { confirmed } from '../ui/confirm'
import { showPopup } from '../ui/CanvasMenu'
import { useLayoutEffect, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react'
import { ChevronDown, Globe2, Table2, X } from 'lucide-react'
import type { Entry, MenuItem } from '@core/types'
import { desktop, native, host } from '../sources/runtime'
import { closeFileTabs, tabActions, tabTargets, type TabAction } from './tabActions'
import { jumpToPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { FileIcon } from './Directory'
import { usePlugins } from '../plugins/store'
import type { ProjectTab } from '@core/plugins'
import { hasCanvas } from '../projects/store'
import { closeItems, openItem, useProjectTabs } from '../projects/tabs'

const none: ProjectTab[] = []

/** The workspace and browser launcher stay reachable when file tabs overflow. */
export function WorkspaceTabs({ root }: { root: Entry }) {
  const tr = useT()
  const tabs = useUi((s) => s.tabs)
  const editing = useUi((s) => s.editingTab)
  const preview = useUi((s) => s.preview)
  const browser = useUi((s) => s.browser)
  const dirty = usePlugins((s) => s.dirty)
  const active = preview?.files[preview.index]
  const browsing = browser === 'visible'
  /** Things in the project of a plugin. They stand before the files and the page of the plugin shows them. */
  const items = useProjectTabs((s) => s.root === root.path ? s.open : none), at = useProjectTabs((s) => s.root === root.path ? s.at : null)
  const item = active || browsing ? null : at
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
  }, [active?.path, browser, tabs, items, item])

  function canLeave(path?: string) {
    const locked = useUi.getState().editingTab
    if (!locked || locked === path) return true
    toast(tr('请先保存或取消表格编辑'), { kind: 'bad' })
    return false
  }

  function activate(file?: Entry) {
    if (!canLeave(file?.path)) return
    if (!file) set({ browser: 'visible', preview: null, pathEditing: null })
    else if (active?.path !== file.path) open([file], 0)
  }

  async function closeFiles(action: TabAction, file?: Entry) {
    if (useUi.getState().root !== root) return
    const targets = tabTargets(tabs, file, action)
    const unsaved = targets.filter((t) => usePlugins.getState().dirty.has(t.path))
    if (unsaved.length && !(await confirmed({ title: tr('插件中有未保存的修改，仍要关闭吗？'), detail: unsaved.map((t) => t.name).join('\n'), action: tr('关闭') }))) return
    // Read after the answer, which can take a while.
    const state = useUi.getState()
    if (state.root !== root) return
    const visible = state.preview?.files[state.preview.index]
    const update = closeFileTabs(state.tabs, targets, visible?.path, state.editingTab)
    if (update.tabs.length !== state.tabs.length) state.set(update)
    if (targets.some((t) => t.path === state.editingTab)) toast(tr('已保留正在编辑的表格'), { kind: 'ok' })
  }

  const closeItem = (action: TabAction, file?: Entry): MenuItem => ({
    id: action,
    label: tr(tabActions[action]),
    enabled: tabTargets(tabs, file, action).some((t) => t.path !== editing),
  })
  const separator: MenuItem = { type: 'separator' }

  async function context(event: MouseEvent<HTMLElement>, file?: Entry) {
    event.preventDefault()
    event.stopPropagation()
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const items: MenuItem[] = file
      ? [
          closeItem('close', file),
          closeItem('others', file),
          closeItem('right', file),
          closeItem('left', file),
          closeItem('all'),
          separator,
          ...(hasCanvas(root.path) ? [{ id: 'locate', label: tr('在画布中定位'), enabled: !editing }] : []),
          ...(desktop
            ? [
                {
                  id: 'reveal',
                  label: tr(host.platform === 'darwin' ? '在 Finder 中显示' : '在文件夹中显示'),
                },
              ]
            : []),
          { id: 'copy-path', label: tr('复制路径') },
        ]
      : [{ id: 'browser', label: tr('关闭浏览器') }, separator, closeItem('all')]
    try {
      const choice = await showPopup(
        items,
        Math.round(event.clientX || left),
        Math.round(event.clientY || bottom)
      )
      const state = useUi.getState()
      if (!choice || state.root !== root) return
      if (file && !state.tabs.some((t) => t.id === file.id && t.path === file.path)) return
      if (choice === 'browser') set({ browser: 'closed' })
      else if (Object.hasOwn(tabActions, choice)) closeFiles(choice as TabAction, file)
      else if (file && choice === 'copy-path') {
        await host.copyText(file.path)
        toast(tr('已复制路径'), { kind: 'ok' })
      } else if (file && choice === 'reveal') await host.reveal(file.path)
      else if (file && choice === 'locate' && canLeave()) {
        set({ preview: null, mode: 'canvas', pathEditing: null })
        requestAnimationFrame(() => {
          if (useUi.getState().root === root) void jumpToPath(file.path)
        })
      }
    } catch {
      toast(tr('标签操作失败，请重试'), { kind: 'bad' })
    }
  }

  async function itemContext(event: MouseEvent<HTMLElement>, { id }: ProjectTab) {
    event.preventDefault()
    event.stopPropagation()
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const choice = await showPopup([{ id: 'close', label: tr('关闭标签页') }, { id: 'others', label: tr('关闭其他标签页'), enabled: items.length + tabs.length > 1 }], Math.round(event.clientX || left), Math.round(event.clientY || bottom)).catch(() => null)
    if (!choice || useUi.getState().root !== root) return
    if (choice === 'close') return closeItems((x) => x === id)
    if (!canLeave()) return
    closeItems((x) => x !== id)
    void closeFiles('all')
  }

  async function showTabs(event: MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    try {
      const choice = await showPopup(
        [
          ...(browser !== 'closed' ? [{ id: 'browser', label: tr('浏览器') }] : []),
          ...items.map((t, i) => ({ id: 'item:' + i, label: t.name + (item === t.id ? '  ✓' : '') })),
          ...tabs.map((t, i) => ({ id: 'tab:' + i, label: nodeTitle(t.name) + (active?.path === t.path ? '  ✓' : '') })),
          ...(tabs.length ? [separator, closeItem('all')] : []),
        ],
        Math.round(rect.left),
        Math.round(rect.bottom + 4)
      )
      const state = useUi.getState()
      if (choice === null || state.root !== root) return
      if (choice === 'browser') return activate()
      if (choice === 'all') return closeFiles('all')
      if (choice.startsWith('item:')) return canLeave() && openItem(items[Number(choice.slice(5))].id)
      const match = state.tabs.find((t) => t.path === tabs[Number(choice.slice(4))]?.path)
      if (match) activate(match)
    } catch {
      toast(tr('无法打开标签列表，请重试'), { kind: 'bad' })
    }
  }

  function keyDown(e: KeyboardEvent<HTMLButtonElement>, close: () => void) {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const buttons = Array.from(rail.current!.querySelectorAll<HTMLButtonElement>('[role=tab]'))
    const i = buttons.indexOf(e.currentTarget)
    if (i < 0) return
    const count = buttons.length
    const indices: Record<string, number> = {
      ArrowLeft: (i + count - 1) % count,
      ArrowRight: (i + 1) % count,
      Home: 0,
      End: count - 1,
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      close()
      requestAnimationFrame(() => {
        const next = rail.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')
        next?.[Math.min(i, next.length - 1)]?.focus()
      })
    } else if (Object.hasOwn(indices, e.key)) {
      e.preventDefault()
      e.stopPropagation()
      const button = buttons[indices[e.key]]
      button.focus()
      button.click()
    } else if (e.key === ' ') e.stopPropagation()
  }

  function itemTab(t: ProjectTab) {
    const close = () => closeItems((x) => x === t.id), hint = tr('关闭') + ' ' + t.name
    return (
      <div key={'item:' + t.id} className="wb-tab" onContextMenu={(e) => void itemContext(e, t)}
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); close() } }}>
        <button role="tab" aria-selected={item === t.id} aria-label={t.name} aria-haspopup="menu" title={t.name} onKeyDown={(e) => keyDown(e, close)} onClick={() => { if (canLeave()) openItem(t.id) }}>
          <Table2 className="project-item" /><span>{t.name}</span>
        </button>
        <button title={hint} aria-label={hint} onClick={close}><X /></button>
      </div>
    )
  }

  function tab(file?: Entry) {
    const title = file ? nodeTitle(file.name) : tr('浏览器')
    const selected = file ? active?.path === file.path : browsing
    const locked = !!file && editing === file.path
    const close = () => (file ? closeFiles('close', file) : set({ browser: 'closed' }))
    const hint = locked
      ? tr('请先保存或取消表格编辑')
      : file
        ? tr('关闭') + ' ' + file.name
        : tr('关闭浏览器')
    return (
      <div
        key={file?.path ?? 'browser'}
        className="wb-tab"
        data-editing={locked}
        onContextMenu={(e) => void context(e, file)}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault()
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            close()
          }
        }}
      >
        <button
          role="tab"
          aria-selected={selected}
          aria-label={title}
          aria-haspopup="menu"
          title={file?.path ?? title}
          onKeyDown={(e) => keyDown(e, close)}
          onClick={() => activate(file)}
        >
          {file ? <FileIcon entry={file} /> : <Globe2 />}
          <span>{title}{file && dirty.has(file.path) && <b className="tab-dirty" title={tr('有未保存的修改')}> •</b>}</span>
        </button>
        <button title={hint} aria-label={hint} disabled={locked} onClick={close}>
          <X />
        </button>
      </div>
    )
  }
  return (
    <>
      <div className="wb-tabs" role="tablist" aria-label={tr('已打开的预览')}>
        <div className="wb-file-tabs" ref={rail}>
          {items.map(itemTab)}
          {native && browser !== 'closed' && tab()}
          {tabs.map((t) => tab(t))}
        </div>
      </div>
      {overflow && (
        <button className="tab-picker" title={tr('所有打开的标签页')} aria-haspopup="menu" onClick={showTabs}>
          <ChevronDown />
        </button>
      )}
      {native && browser === 'closed' && (
        <button className="browser-add" title={tr('新建浏览器标签')} onClick={() => activate()}>
          <Globe2 />
        </button>
      )}
    </>
  )
}
