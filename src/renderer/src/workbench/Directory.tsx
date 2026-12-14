import { hiddenFolder } from '@core/folderVisibility'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { directoryWindow } from './directoryWindow'
import { isSeed, kindLabel } from '@core/seed'
import { Sprout, File, FileText, Folder, ImageIcon, Table2, Film } from 'lucide-react'
import { entryRevision, isTextual, type Entry } from '@core/types'
import { LAYOUT_FILE } from '@core/directoryLayout'
import { isCsv } from '@core/csvTable'
import { engine, source } from '../App'
import { desktop } from '../sources/runtime'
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

export function useEntries(path?: string, reuseCanvas = false) {
  const initial = useMemo(() => reuseCanvas && path ? engine?.cachedFiles(path) ?? null : null, [path, reuseCanvas])
  const [items, setItems] = useState<Entry[] | null>(initial)
  const [reload, bump] = useState(0)
  const refresh = useUi((s) => s.refresh)
  useEffect(() => {
    if (!path) return
    const unwatch = source.onDirectoryChange(event => {
      if (desktop || event.paths.includes(path)) bump(n => n + 1)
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
    const list = source.list(path, first => {
      if (!reuseCanvas || initial) return
      void layout.then(snapshot => {
        if (alive) setItems(previous => previous ?? (snapshot.document ? first.filter(e => e.name !== LAYOUT_FILE) : first))
      }, () => {})
    }, controller.signal)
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
  const names = usePreferences(s => s.settings.hiddenFolders)
  return useMemo(() => {
    if (!items || !names.length) return items
    const hidden = new Set(names)
    return items.filter(e => !hiddenFolder(e, hidden))
  }, [items, names])
}

// Reuse the canvas thumbnail cache for large local assets. Avoid starting
// decoders for rows that only crossed the viewport during a fast scroll.
const DirectoryMedia = memo(function DirectoryMedia({ entry }: { entry: Entry }) {
  const thumbnail = desktop && (entry.fileType === 'video' || entry.size > 512 * 1024)
  const [poster, setPoster] = useState<string | null>()
  useEffect(() => {
    if (!thumbnail) return
    let active = true, url: string | undefined
    const pending = setTimeout(async () => {
      const blob = await source.thumbnail(entry, 320).catch(() => null)
      if (!active) return
      if (blob) url = URL.createObjectURL(blob)
      setPoster(url ?? null)
    }, 70)
    return () => {
      active = false
      clearTimeout(pending)
      if (url) URL.revokeObjectURL(url)
    }
  }, [entry, thumbnail])
  if (thumbnail && poster === undefined) return <FileIcon entry={entry} />
  if (poster) return <img src={poster} alt="" onError={() => setPoster(null)} />
  return entry.fileType === 'image'
    ? <img loading="lazy" decoding="async" alt="" src={source.contentUrl(entry)} />
    : <video muted preload="metadata" src={source.contentUrl(entry)} />
}, (a, b) => entryRevision(a.entry) === entryRevision(b.entry))

export function Directory({ dir }: { dir: Entry }) {
  const tr = useT()
  const mode = useUi((s) => s.mode)
  const selected = useUi((s) => s.selected)
  const entries = useEntries(dir.path, true)
  const items = useMemo(() => !entries ? [] :
    mode === 'gallery'
      ? entries.filter(
          (e) => (isSeed(e) && !e.seed?.result) || e.kind === 'dir' || e.fileType === 'image' || e.fileType === 'video'
        )
      : entries, [mode, entries])
  const section = useRef<HTMLElement>(null)
  const [viewport, measure] = useState({ width: 0, height: 0, top: 0 })
  const virtual = items.length > 200
  useLayoutEffect(() => {
    const el = section.current
    if (!el) return
    el.scrollTop = 0
    if (!virtual) return
    const update = () => measure({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [dir.path, mode, virtual])
  const range = virtual && directoryWindow(mode, items.length, viewport.width, viewport.height, viewport.top)
  if (!entries) return <div className="wb-placeholder">{tr('正在读取…')}</div>
  const open = (entry: Entry) => {
    if (entry.kind === 'dir') return void jumpToPath(entry.path)
    const files = items.filter((i) => i.kind === 'file')
    useUi.getState().open(files, files.indexOf(entry))
  }
  return (
    <section
      ref={section}
      className={'directory ' + mode}
      style={range ? {
        gridTemplateColumns: 'repeat(' + range.columns + ',minmax(0,1fr))',
        overflowAnchor: 'none',
      } : undefined}
      onContextMenu={(ev) => {
        ev.preventDefault()
        void contextMenu({ x: ev.clientX, y: ev.clientY, dir, target: null, isRoot: false })
      }}
    >
      {items.length === 0 && (
        <div className="wb-placeholder">{mode === 'gallery' ? tr('这个目录没有图片或视频') : tr('空文件夹')}</div>
      )}
      {range && range.before > 0 && <div aria-hidden style={{ gridColumn: '1/-1', flex: 'none', height: range.before }} />}
      {(range ? items.slice(range.start, range.end) : items).map((e) => (
        <button
          key={entryRevision(e)}
          style={range ? { height: range.row, boxSizing: 'border-box' } : undefined}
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
          ) : mode !== 'list' && (e.fileType === 'image' || e.fileType === 'video') ? (
            <DirectoryMedia entry={e} />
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
      {range && range.after > 0 && <div aria-hidden style={{ gridColumn: '1/-1', flex: 'none', height: range.after }} />}
    </section>
  )
}
