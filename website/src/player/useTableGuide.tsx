import { useLayoutEffect, useMemo, useRef } from 'react'
import { Film } from 'lucide-react'
import { PlaybackImage } from '../PlaybackMedia'
import type { FileVersion, ReplayState } from '@core/operations'
import { attachmentInSnapshot, type ResourceUrls } from '../resources'
import { basename } from './format'
import type { Guidance } from './direction'
import { tableReferences } from './tableReferences'
import type { Controller } from './useReplayController'

// The shared CSV viewer stays unaware of replay timing, navigation and annotations.
export function useTableGuide(
  table: Guidance['table'],
  snapshot: ReplayState,
  csvPath: string,
  urls: ResourceUrls,
  browseFile: Controller['browseFile']
) {
  const container = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const viewport = container.current
    const grid = viewport?.querySelector('table')
    if (!table || !viewport || !grid) return
    const rows = table.rows.map((i) => grid.tBodies[0]?.rows[i]).filter(Boolean)
    if (rows.length !== table.rows.length) return
    const first = rows[0],
      last = rows[rows.length - 1]
    const focus = table.column === undefined ? null : first.cells[table.column]
    // Use untransformed positions during the zoom. Never scroll the page
    // or force a reader back to the highlighted row after manual scrolling.
    const position = () => {
      const header = grid.tHead?.offsetHeight ?? 0
      const space = viewport.clientHeight - header
      const height = last.offsetTop + last.offsetHeight - first.offsetTop
      viewport.scrollTop = first.offsetTop - header - Math.max(0, (space - height) / 2)
      if (focus) {
        const key = first.cells[0]
        const pinned = focus !== key && getComputedStyle(key).position === 'sticky' ? key.offsetWidth : 0
        viewport.scrollLeft =
          focus.offsetLeft - (pinned || Math.max(0, (viewport.clientWidth - focus.offsetWidth) / 2))
      }
    }
    const observer = new ResizeObserver(position)
    observer.observe(viewport)
    observer.observe(grid)
    position()
    const stop = () => observer.disconnect()
    const events = ['wheel', 'pointerdown', 'keydown']
    events.forEach((name) => viewport.addEventListener(name, stop, { passive: true }))
    return () => {
      stop()
      events.forEach((name) => viewport.removeEventListener(name, stop))
    }
  }, [table])
  const renderCell = useMemo(() => {
    if (!table) return
    const cache = new Map<string, FileVersion | null>()
    const lookup = (name: string) => {
      if (!cache.has(name)) cache.set(name, attachmentInSnapshot(snapshot, csvPath, name))
      return cache.get(name)!
    }
    return (value: string) => {
      if (!value) return
      const files = tableReferences(value, lookup)
      if (!files || !files.every((file) => /^(image|video)\//.test(urls.resources[file.resourceId]?.mime)))
        return
      return (
        <div className="guide-references">
          {files.map((file) => (
            <button
              type="button"
              key={file.id}
              title={file.path}
              aria-label={'查看参考 · ' + file.path}
              onClick={() =>
                browseFile({ state: snapshot, viewer: { nodeId: file.nodeId, versionId: file.id } })
              }
            >
              {urls.resources[file.resourceId].mime.startsWith('image/') ? (
                <PlaybackImage src={urls.get(file.resourceId)} loading="lazy" alt={basename(file.path)} />
              ) : (
                <>
                  <Film size={15} />
                  <span>{basename(file.path)}</span>
                </>
              )}
            </button>
          ))}
        </div>
      )
    }
  }, [table, snapshot, csvPath, urls, browseFile])
  return { container, renderCell }
}
