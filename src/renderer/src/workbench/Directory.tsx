import { Select } from '../ui/Select'
import { RenameBox } from '../ui/RenameBox'
import './directory.css'
import { MediaThumbnail } from './MediaThumbnail'
import { hiddenFolder } from '@core/folderVisibility'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  directoryWindow,
  directoryKeyIndex,
  rememberDirectory,
  type DirectoryPosition,
} from './directoryWindow'
import { isSeed, kindLabel, nodeTitle } from '@core/seed'
import {
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  AudioLines,
  File,
  FileText,
  Folder,
  ImageIcon,
  Table2,
  Film,
} from 'lucide-react'
import { entryRevision, isPicture, isTextual, type Entry } from '@core/types'
import { LAYOUT_FILE } from '@core/directoryLayout'
import { isCsv } from '@core/csvTable'
import { engine, source } from '../App'
import { EntryPluginIcon } from '../plugins/look'
import { desktop, phone } from '../sources/runtime'
import { fmtSize } from '../canvas/engine'
import { useUi } from '../ui/store'
import { contextMenu, jumpToPath, toast } from '../ui/ops'

const kindIcons = { image: ImageIcon, video: Film, audio: AudioLines }
export function FileIcon({ entry }: { entry: Entry }) {
  if (isSeed(entry)) {
    const Kind = entry.seed?.kind ? kindIcons[entry.seed.kind] : FileText
    return <Kind color="#268576" />
  }
  if (entry.kind === 'dir') return <Folder fill="#7bb0ff" color="#478ef9" />
  if (entry.plugin && (entry.plugin.folder || !entry.plugin.key.startsWith('builtin:'))) return <EntryPluginIcon id={entry.plugin.key} />
  if (isCsv(entry.name)) return <Table2 color="#259968" />
  if (entry.fileType === 'image') return <ImageIcon color="#378c87" />
  if (entry.fileType === 'video') return <Film color="#9666dd" />
  return isTextual(entry.fileType) ? <FileText color="#477ee9" /> : <File />
}

export function useEntries(path?: string, reuseCanvas = false) {
  const initial = useMemo(
    () => (reuseCanvas && path ? (engine?.cachedFiles(path) ?? null) : null),
    [path, reuseCanvas]
  )
  const [items, setItems] = useState<Entry[] | null>(initial)
  const [reload, bump] = useState(0)
  const refresh = useUi((s) => s.refresh)
  useEffect(() => {
    if (!path) return
    const unwatch = source.onDirectoryChange((event) => {
      if (desktop || event.paths.includes(path)) bump((n) => n + 1)
    })
    return unwatch
  }, [path])
  useEffect(() => {
    setItems(initial)
  }, [initial])
  useEffect(() => {
    if (!path) return
    let alive = true
    const controller = new AbortController()
    const layout = source.readLayout(path)
    const list = source.list(
      path,
      (first) => {
        if (!reuseCanvas || initial) return
        void layout.then(
          (snapshot) => {
            if (alive)
              setItems(
                (previous) =>
                  previous ?? (snapshot.document ? first.filter((e) => e.name !== LAYOUT_FILE) : first)
              )
          },
          () => {}
        )
      },
      controller.signal
    )
    Promise.all([list, layout]).then(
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
      controller.abort()
    }
  }, [path, reload, refresh])
  const names = usePreferences((s) => s.settings.hiddenFolders)
  return useMemo(() => {
    if (!items || !names.length) return items
    const hidden = new Set(names)
    return items.filter((e) => !hiddenFolder(e, hidden))
  }, [items, names])
}

const sorts = { name: '按名称排序', modified: '最近修改优先', size: '大文件优先' }
type Sort = keyof typeof sorts

function DirectoryTrail({
  count,
  sort,
  changeSort,
}: {
  count?: number
  sort: Sort
  changeSort: (s: Sort) => void
}) {
  const tr = useT()
  const crumbs = useUi((s) => s.crumbs)
  const busy = useUi((s) => s.pathJumping || s.fileBusy)
  const renaming = useUi((s) => !!s.renaming)
  const path = useRef<HTMLDivElement>(null)
  const parent = crumbs.at(-2)
  useLayoutEffect(() => {
    const el = path.current
    if (!el) return
    const end = () => {
      el.scrollLeft = el.scrollWidth
    }
    end()
    const observer = new ResizeObserver(end)
    observer.observe(el)
    return () => observer.disconnect()
  }, [crumbs, renaming])
  if (renaming)
    return (
      <div className="directory-trail">
        <RenameBox directory />
      </div>
    )
  const up = tr('返回上级目录')
  return (
    <nav className="directory-trail" aria-label={tr('当前目录')}>
      <button
        className="directory-up"
        disabled={busy || !parent}
        title={up}
        aria-label={up}
        onClick={() => parent && engine?.flyToId(parent.id)}
      >
        <ArrowUp />
      </button>
      <div className="directory-path" ref={path}>
        {crumbs.map((crumb, i) => (
          <div key={crumb.id}>
            {!!i && <ChevronRight />}
            {i === crumbs.length - 1 ? (
              <strong title={crumb.path} aria-current="location">
                {crumb.name}
              </strong>
            ) : (
              <button title={crumb.path} disabled={busy} onClick={() => engine?.flyToId(crumb.id)}>
                {crumb.name}
              </button>
            )}
          </div>
        ))}
      </div>
      {count !== undefined && (
        <small>
          {count} {tr('项')}
        </small>
      )}
      <Select
        className="directory-sort"
        label={tr(sorts[sort])}
        trigger={<ArrowUpDown />}
        value={sort}
        options={Object.entries(sorts).map(([key, label]) => ({ value: key as Sort, label: tr(label) }))}
        onChange={changeSort}
      />
    </nav>
  )
}

export function Directory({ dir, positions }: { dir: Entry; positions: Map<string, DirectoryPosition> }) {
  const tr = useT()
  const mode = useUi((s) => s.mode)
  const selected = useUi((s) => s.selected)
  const entries = useEntries(dir.path, true)
  const position = useMemo(() => rememberDirectory(positions, dir.path), [positions, dir.path])
  const [sort, setSort] = useState<Sort>(position.sort ?? 'name')
  const items = useMemo(() => {
    if (!entries) return []
    const visible =
      mode === 'gallery'
        ? entries.filter(
            (e) =>
              (isSeed(e) && !e.seed?.result) ||
              e.kind === 'dir' ||
              e.fileType === 'image' ||
              e.fileType === 'video'
          )
        : entries
    if (sort === 'name') return visible
    const key = sort === 'size' ? 'size' : 'mtime'
    return [...visible].sort((a, b) => (a.kind === b.kind ? b[key] - a[key] : a.kind === 'dir' ? -1 : 1))
  }, [mode, entries, sort])
  const section = useRef<HTMLElement>(null)
  const [viewport, measure] = useState({ width: 0, height: 0, top: 0 })
  const virtual = items.length > 200
  const ready = !!entries
  const selectedIndex = useMemo(
    () => (selected ? items.findIndex((e) => e.path === selected.path) : -1),
    [selected, items]
  )
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!ready) return
    if (selectedIndex >= 0) position.selected = selected?.path
    if (restored.current) return
    restored.current = true
    if (document.activeElement === document.body) section.current?.focus({ preventScroll: true })
    if (selectedIndex >= 0) return
    const saved = position.selected && items.find((e) => e.path === position.selected)
    if (saved) engine?.selectEntry(saved)
    else if (selected) engine?.clearSelection()
  }, [ready, position, selectedIndex, selected, items])

  useLayoutEffect(() => {
    const el = section.current
    if (!el || !ready) return
    const update = () => measure({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    const offset = position.scroll[mode]
    if (offset !== undefined) el.scrollTop = offset
    else {
      const selectedPath = useUi.getState().selected?.path
      const index = selectedPath ? items.findIndex((e) => e.path === selectedPath) : -1
      const size = directoryWindow(mode, items.length, el.clientWidth, el.clientHeight, 0)
      const top = Math.floor(index / size.columns) * size.pitch + size.pad
      el.scrollTop = top + size.row > el.clientHeight ? top - el.clientHeight / 2 : 0
    }
    update()
    const scroll = () => {
      position.scroll[mode] = el.scrollTop
      if (virtual) update()
    }
    el.addEventListener('scroll', scroll, { passive: true })
    return () => {
      // A file can open in the same frame as a keyboard scroll, before the scroll event.
      position.scroll[mode] = el.scrollTop
      observer.disconnect()
      el.removeEventListener('scroll', scroll)
    }
  }, [position, mode, virtual, ready])
  const range = directoryWindow(mode, items.length, viewport.width, viewport.height, viewport.top)
  const select = (e: Entry) => {
    position.selected = e.path
    engine?.selectEntry(e)
  }
  const open = (e: Entry) => {
    if (useUi.getState().selected?.path !== e.path) select(e)
    if (e.kind === 'dir') return void jumpToPath(e.path)
    const files = items.filter((i) => i.kind === 'file')
    useUi.getState().open(files, files.indexOf(e))
  }
  const focus = (index: number) => {
    const el = section.current
    if (!el) return
    const entry = items[index]
    select(entry)
    const top = Math.floor(index / range.columns) * range.pitch + range.pad
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + range.row > el.scrollTop + el.clientHeight)
      el.scrollTop = top + range.row - el.clientHeight
    position.scroll[mode] = el.scrollTop
    if (virtual) measure({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop })
    requestAnimationFrame(() =>
      el.querySelector<HTMLButtonElement>('[data-index="' + index + '"]')?.focus({ preventScroll: true })
    )
  }
  const start = virtual ? range.start : 0
  const menu = (e: Entry | null, x: number, y: number) => {
    if (e) select(e)
    void contextMenu({ x, y, dir: e?.kind === 'dir' ? e : dir, target: e, isRoot: false })
  }
  // iOS has no contextmenu for a held finger. Scrolling cancels the pointer, and lifting it afterwards is no tap.
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; x: number; y: number; opened?: boolean }>({ x: 0, y: 0 })
  const release = () => clearTimeout(hold.current.timer)
  useEffect(() => release, [])
  return (
    <div
      className="directory-browser"
      onMouseDown={(e) => {
        if (e.button === 3 || e.button === 4) {
          e.preventDefault()
          if (!useUi.getState().pathJumping && !useUi.getState().renaming)
            e.button === 3 ? engine?.back() : engine?.forward()
        }
      }}
    >
      <DirectoryTrail
        count={ready ? items.length : undefined}
        sort={sort}
        changeSort={(value) => {
          position.sort = value
          position.scroll = {}
          if (section.current) section.current.scrollTop = 0
          setSort(value)
        }}
      />
      <section
        ref={section}
        className={'directory ' + mode}
        aria-label={dir.name}
        tabIndex={0}
        {...(phone && {
          onPointerDown: (ev: React.PointerEvent) => {
            release()
            const { clientX: x, clientY: y } = ev, el = (ev.target as HTMLElement).closest<HTMLElement>('.directory-item')?.querySelector<HTMLElement>('[data-index]')
            hold.current = { x, y }
            if (!ev.isPrimary) return
            const e = el ? items[Number(el.dataset.index)] : null
            hold.current.timer = setTimeout(() => { hold.current.opened = true; menu(e, x, y) }, 500)
          },
          onPointerMove: (ev: React.PointerEvent) => { if (Math.hypot(ev.clientX - hold.current.x, ev.clientY - hold.current.y) > 10) release() },
          onPointerUp: release, onPointerCancel: release,
          onClickCapture: (ev: React.MouseEvent) => { if (hold.current.opened) { hold.current.opened = false; ev.preventDefault(); ev.stopPropagation() } },
        })}
        data-selection={selectedIndex >= 0 ? selected?.path : undefined}
        style={{ gridTemplateColumns: 'repeat(' + range.columns + ',minmax(0,1fr))', overflowAnchor: 'none' }}
        onMouseDown={(ev) => {
          if (ev.target === ev.currentTarget && ev.button === 0) {
            position.selected = undefined
            engine?.clearSelection()
          }
        }}
        onKeyDown={(ev) => {
          if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.nativeEvent.isComposing) return
          const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-index]')
          if (!el && ev.target !== ev.currentTarget) return
          const from = el ? Number(el.dataset.index) : selectedIndex
          const next = directoryKeyIndex(ev.key, from, range.columns, items.length)
          if (next !== null) {
            ev.preventDefault()
            focus(next)
          } else if (ev.key === 'Enter' && items[from]) {
            ev.preventDefault()
            if (!ev.repeat) open(items[from])
          } else if (ev.key === 'Backspace') {
            ev.preventDefault()
            if (!ev.repeat && !useUi.getState().pathJumping) engine?.back()
          }
        }}
        onContextMenu={(ev) => {
          ev.preventDefault()
          release()
          if (!hold.current.opened) menu(null, ev.clientX, ev.clientY)
        }}
      >
        {!ready ? (
          <div className="wb-placeholder">{tr('正在读取…')}</div>
        ) : (
          items.length === 0 && (
            <div className="wb-placeholder">
              {mode === 'gallery' ? tr('这个目录没有图片或视频') : tr('空文件夹')}
            </div>
          )
        )}
        {virtual && range.before > 0 && (
          <div aria-hidden style={{ gridColumn: '1/-1', flex: 'none', height: range.before }} />
        )}
        {(virtual ? items.slice(start, range.end) : items).map((e, i) => (
          <div
            className="directory-item"
            key={entryRevision(e)}
            style={{ height: range.row }}
            onContextMenu={(ev) => {
              ev.preventDefault()
              ev.stopPropagation()
              release()
              // Android sends this as well, after the held finger opened the menu.
              if (!hold.current.opened) menu(e, ev.clientX, ev.clientY)
            }}
          >
            <button
              className="directory-entry"
              title={e.name}
              data-index={start + i}
              aria-pressed={selected?.path === e.path}
              onClick={() => phone ? open(e) : select(e)}
              onDoubleClick={() => open(e)}
            >
              {mode !== 'list' && e.seed ? (
                <div className={'seed-tile ' + e.seed.kind}>
                  <FileIcon entry={e} />
                  {e.seed.kind && kindLabel[e.seed.kind]} · {e.seed.phase}
                </div>
              ) : mode !== 'list' && isPicture(e.fileType) ? (
                <MediaThumbnail entry={e} edge={320} />
              ) : (
                <FileIcon entry={e} />
              )}
              <span>{nodeTitle(e.name)}</span>
              {mode === 'list' && (
                <>
                  <small>{e.kind === 'dir' ? tr('文件夹') : (e.seed?.phase ?? fmtSize(e.size))}</small>
                  <small>{new Date(e.mtime).toLocaleDateString()}</small>
                </>
              )}
            </button>
            {e.kind === 'dir' && (
              <button
                className="directory-enter"
                title={tr('进入文件夹')}
                aria-label={tr('进入文件夹') + ' ' + e.name}
                onClick={() => open(e)}
              >
                <ChevronRight />
              </button>
            )}
          </div>
        ))}
        {virtual && range.after > 0 && (
          <div aria-hidden style={{ gridColumn: '1/-1', flex: 'none', height: range.after }} />
        )}
      </section>
    </div>
  )
}
