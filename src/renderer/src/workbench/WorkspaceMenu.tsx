import { usePluginText } from '../plugins/messages'
import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Ellipsis, Search } from 'lucide-react'
import type { Entry, MenuItem } from '@core/types'
import { desktop, host } from '../sources/runtime'
import { openProjectPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { CloudNotes, TrashBin } from './Cloud'
import { recentFolders, rememberFolder } from './sessionProjects'

export function WorkspaceMenu({
  root,
  onPick,
  onRoot,
  onSearch,
}: {
  root: Entry
  onSearch: () => void
  onPick: () => void
  onRoot: (entry: Entry) => void
}) {
  const tr = useT()
  const pluginText = usePluginText()
  const [panel, show] = useState<{ kind: 'notes' | 'trash'; entry: Entry }>()
  const dialog = useRef<HTMLDialogElement>(null)
  const browsing = useUi((s) => s.browser === 'visible')
  useEffect(() => {
    if (!desktop) return
    rememberFolder(root.path)
  }, [root.path])
  useEffect(() => {
    if (panel) dialog.current?.showModal()
  }, [panel])
  const close = () => dialog.current?.close()
  const menu = async (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const { navigation, preview, selected } = useUi.getState()
    const dir = navigation.dir ?? root
    const entry = preview?.files[preview.index] ?? selected ?? dir
    const recent = desktop ? recentFolders().filter((p) => p !== root.path) : []
    const items: MenuItem[] = [{ id: 'search', label: tr('搜索项目') }]
    items.push({ id: 'open', label: tr('选择项目目录…') })
    if (desktop) {
      items.push({ id: 'plugins', label: pluginText('plugins'), enabled: !useUi.getState().editingTab })
      if (recent.length)
        items.push({
          id: 'recent',
          label: tr('最近打开的文件夹'),
          submenu: recent.map((label, i) => ({ id: 'recent:' + i, label })),
        })
    } else {
      items.push({ id: 'notes', label: '查看笔记 · ' + entry.name }, { id: 'trash', label: tr('回收站') })
    }
    try {
      const id = await host.popupMenu(items, Math.round(rect.left), Math.round(rect.bottom + 4))
      if (!id || useUi.getState().root !== root) return
      if (id === 'search') onSearch()
      else if (id === 'plugins') useUi.getState().set({ pluginManager: true })
      else if (id === 'notes' || id === 'trash') show({ kind: id, entry: id === 'notes' ? entry : dir })
      else if (id === 'open') onPick()
      else if (id.startsWith('recent:')) {
        await openProjectPath(recent[Number(id.slice(7))], onRoot)
      }
    } catch {
      toast('无法打开目录菜单或文件夹', { kind: 'bad' })
    }
  }
  if (browsing) return <span className="menu-reserve" aria-hidden="true" />
  return (
    <>
      <button
        className="project-search-open"
        title={tr('搜索项目') + (host.platform === 'darwin' ? '  ⇧⌘F' : '  Ctrl+Shift+F')}
        aria-label={tr('搜索项目')}
        onClick={onSearch}
      >
        <Search />
      </button>
      <button title={tr('工作区菜单')} aria-haspopup="menu" onClick={menu}>
        <Ellipsis />
      </button>
      {panel && (
        <dialog
          className={'wb-dialog wb-' + panel.kind + '-dialog'}
          ref={dialog}
          onKeyDown={(e) => e.stopPropagation()}
          onClose={() => show(undefined)}
        >
          {panel.kind === 'notes' && <CloudNotes entry={panel.entry} onClose={close} />}
          {panel.kind === 'trash' && <TrashBin onClose={close} />}
        </dialog>
      )}
    </>
  )
}
