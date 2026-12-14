import { hiddenFolder } from '@core/folderVisibility'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { useEffect, useMemo, useState } from 'react'
import { isSeed, kindLabel } from '@core/seed'
import { Sprout, File, FileText, Folder, ImageIcon, Table2, Film } from 'lucide-react'
import { entryRevision, isTextual, type Entry } from '@core/types'
import { LAYOUT_FILE } from '@core/directoryLayout'
import { isCsv } from '@core/csvTable'
import { engine, source } from '../App'
import { fmtSize } from '../canvas/engine'
import { useUi } from '../ui/store'
import { contextMenu, jumpToPath, toast } from '../ui/ops'

export function FileIcon({ entry }: { entry: Entry }) {
  if (isSeed(entry)) return <Sprout color="#268576" />
  if (entry.kind === 'dir') return <Folder fill="#7bb0ff" color="#478ef9" />
  if (isCsv(entry.name)) return <Table2 color="#259968" />
  if (entry.fileType === 'image') return <ImageIcon color="#378c87" />
  if (entry.fileType === 'video') return <Film color="#9666dd" />
  return isTextual(entry.fileType) ? <FileText color="#477ee9" /> : <File />
}

export function useEntries(path?: string) {
  const [items, setItems] = useState<Entry[] | null>(null)
  const [reload, bump] = useState(0)
  const refresh = useUi((s) => s.refresh)
  useEffect(() => {
    if (!path) return
    const unwatch = source.onDirectoryChange(() => bump((n) => n + 1))
    return unwatch
  }, [path])
  useEffect(() => {
    setItems(null)
  }, [path])
  useEffect(() => {
    if (!path) return
    let alive = true
    Promise.all([source.list(path), source.readLayout(path)]).then(
      ([items, layout]) => {
        if (alive) setItems(layout.document ? items.filter((e) => e.name !== LAYOUT_FILE) : items)
      },
      () => {
        if (alive) {
          toast('无法读取目录')
          setItems([])
        }
      }
    )
    return () => {
      alive = false
    }
  }, [path, reload, refresh])
  const names = usePreferences(s => s.settings.hiddenFolders)
  return useMemo(() => {
    if (!items || !names.length) return items
    const hidden = new Set(names)
    return items.filter(e => !hiddenFolder(e, hidden))
  }, [items, names])
}

export function Directory({ dir }: { dir: Entry }) {
  const tr = useT()
  const mode = useUi((s) => s.mode)
  const selected = useUi((s) => s.selected)
  const entries = useEntries(dir.path)
  if (!entries) return <div className="wb-placeholder">{tr('正在读取…')}</div>
  const items =
    mode === 'gallery'
      ? entries.filter(
          (e) => (isSeed(e) && !e.seed?.result) || e.kind === 'dir' || e.fileType === 'image' || e.fileType === 'video'
        )
      : entries
  const open = (entry: Entry) => {
    if (entry.kind === 'dir') return void jumpToPath(entry.path)
    const files = items.filter((i) => i.kind === 'file')
    useUi.getState().open(files, files.indexOf(entry))
  }
  return (
    <section
      className={'directory ' + mode}
      onContextMenu={(ev) => {
        ev.preventDefault()
        void contextMenu({ x: ev.clientX, y: ev.clientY, dir, target: null, isRoot: false })
      }}
    >
      {items.length === 0 && (
        <div className="wb-placeholder">{mode === 'gallery' ? tr('这个目录没有图片或视频') : tr('空文件夹')}</div>
      )}
      {items.map((e) => (
        <button
          key={entryRevision(e)}
          title={e.name}
          aria-pressed={selected?.path === e.path}
          onClick={() => engine?.selectEntry(e)}
          onDoubleClick={() => open(e)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') open(e)
          }}
          onContextMenu={(ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            void contextMenu({
              x: ev.clientX,
              y: ev.clientY,
              dir: e.kind === 'dir' ? e : dir,
              target: e,
              isRoot: false,
            })
          }}
        >
          {mode !== 'list' && e.seed ? (
            <div className={'seed-tile ' + e.seed.kind}>
              <Sprout />
              {e.seed.kind && kindLabel[e.seed.kind]} · {e.seed.phase}
            </div>
          ) : mode !== 'list' && e.fileType === 'image' ? (
            <img loading="lazy" alt="" src={source.contentUrl(e)} />
          ) : mode !== 'list' && e.fileType === 'video' ? (
            <video muted preload="metadata" src={source.contentUrl(e)} />
          ) : (
            <FileIcon entry={e} />
          )}
          <span>{e.name}</span>
          {mode === 'list' && (
            <>
              <small>{e.kind === 'dir' ? tr('文件夹') : (e.seed?.phase ?? fmtSize(e.size))}</small>
              <small>{new Date(e.mtime).toLocaleDateString()}</small>
            </>
          )}
        </button>
      ))}
    </section>
  )
}
