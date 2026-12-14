import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Ellipsis, X } from 'lucide-react'
import type { Entry, MenuItem } from '@core/types'
import { desktop, host } from '../sources/runtime'
import { jumpToPath, openProjectPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { CloudNotes, TrashBin } from './Cloud'
import { FileIcon, useEntries } from './Directory'
import { recentFolders, rememberFolder } from './sessionProjects'

function FileSearch({ dir, close }: { dir: Entry; close: () => void }) {
  const tr = useT()
  const items = useEntries(dir.path)
  const [query, search] = useState('')
  const matches = items?.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <header className="wb-heading">
        <strong>搜索「{dir.name}」</strong>
        <button title={tr('关闭搜索')} onClick={close}>
          <X />
        </button>
      </header>
      <input
        autoFocus
        type="search"
        aria-label={tr('搜索当前目录')}
        placeholder={tr('输入文件或文件夹名称')}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="wb-results">
        {!matches
          ? tr('正在读取…')
          : matches.length
            ? matches.slice(0, 100).map((item) => (
                <button
                  key={item.path}
                  onClick={() => {
                    close()
                    const ui = useUi.getState()
                    if (item.kind === 'dir') {
                      ui.set({ preview: null })
                      void jumpToPath(item.path)
                    } else ui.open([item], 0)
                  }}
                >
                  <FileIcon entry={item} />
                  <span>{item.name}</span>
                </button>
              ))
            : tr('没有匹配的文件')}
        {matches && matches.length > 100 && <p>{tr('仅显示前 100 项，请细化搜索条件。')}</p>}
      </div>
    </>
  )
}

export function WorkspaceMenu({
  root,
  onPick,
  onRoot,
}: {
  root: Entry
  onPick: () => void
  onRoot: (entry: Entry) => void
}) {
  const tr = useT()
  const [panel, show] = useState<{ kind: 'search' | 'notes' | 'trash'; entry: Entry }>()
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
    const items: MenuItem[] = [{ id: 'search', label: tr('搜索当前目录') }]
    items.push({ id: 'open', label: tr('选择项目目录…') })
    if (desktop) {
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
      if (id === 'search' || id === 'notes' || id === 'trash') show({ kind: id, entry: id === 'notes' ? entry : dir })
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
          {panel.kind === 'search' && <FileSearch dir={panel.entry} close={close} />}
        </dialog>
      )}
    </>
  )
}
