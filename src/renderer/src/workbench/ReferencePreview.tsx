import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AudioLines, Film, ImageIcon, Play, X, ChevronLeft, ChevronRight } from 'lucide-react'
import { referenceName, type SeedRef } from '@core/seed'
import { videoSizeIssue, type VideoPixelRange } from '@core/referenceVideo'
import type { Entry } from '@core/types'
import { directorySource as source, host, assetRoot, seedHost } from '../sources/runtime'
import { useUi } from '../ui/store'
import { useT } from '../preferences/i18n'

export function referenceKey(item: SeedRef) {
  return item.expectedHash ? item.path + '\0' + item.expectedHash : item.path
}

function useLiveEntry(item: SeedRef, base: string, known?: Entry) {
  const root = useUi((s) => s.root?.path)
  const [resolved, set] = useState<Entry | null>()
  useEffect(() => {
    if (!root || known) return
    let live = true
    const path = [assetRoot(root).replace(/[\\/]+$/, ''), base, item.path]
      .filter((part, i) => i === 0 || part)
      .join('/')
    void host.resolve(path).then(
      (result) => {
        const e = result.entry
        if (live)
          set(result.inRoot && !result.hidden && e?.kind === 'file' && e.fileType === item.kind ? e : null)
      },
      () => {
        if (live) set(null)
      }
    )
    return () => {
      live = false
    }
  }, [root, base, item.path, item.kind, known])
  return known ?? resolved
}

// A reused recipe can point to a changed file. Only promote a thumbnail to
// the prompt editor after the current revision has matched the pinned hash.
function useVerifiedEntry(entry: Entry | null | undefined, expectedHash?: string) {
  const [verified, set] = useState<{ key: string; ok: boolean }>()
  const key = entry && expectedHash ? source.contentUrl(entry) + '|' + expectedHash : undefined
  const path = entry?.path
  useEffect(() => {
    if (!key || !path) return
    let live = true
    void seedHost.history(path).then(
      (h) => {
        if (live) set({ key, ok: h.hash === expectedHash })
      },
      () => {
        if (live) set({ key, ok: false })
      }
    )
    return () => {
      live = false
    }
  }, [key, path, expectedHash])
  return !expectedHash || (key && verified?.key === key ? verified.ok : undefined)
}

// Only selected video references are probed. Release the decoder after metadata
// loads. The host rechecks the file on submit, including unsupported codecs.
export function VideoReferenceHint({ item, limits }: { item: SeedRef; limits: VideoPixelRange }) {
  const tr = useT()
  const entry = useLiveEntry(item, '')
  const url = entry && source.contentUrl(entry)
  const [result, setResult] = useState<{ url: string; width: number; height: number }>()
  useEffect(() => {
    if (!url) return
    const video = document.createElement('video')
    const release = () => {
      video.onloadedmetadata = video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () => {
      if (video.videoWidth && video.videoHeight)
        setResult({ url, width: video.videoWidth, height: video.videoHeight })
      release()
    }
    video.onerror = release
    video.src = url
    return release
  }, [url])
  if (!result || result.url !== url) return null
  const issue = videoSizeIssue(item.path, result.width, result.height, limits, tr)
  return issue ? <p role="alert">{issue}</p> : null
}

export function ReferenceThumb({
  item,
  known,
  base = '',
  onResolve,
}: {
  item: SeedRef
  base?: string
  known?: Entry
  onResolve?: (entry: Entry) => void
}) {
  const entry = useLiveEntry(item, base, known)
  const verified = useVerifiedEntry(entry, item.kind === 'image' ? item.expectedHash : undefined)
  // A pinned clip is not hashed just to draw its thumbnail.
  const shown = item.kind === 'image' ? !!verified : item.kind === 'video' && !item.expectedHash
  useEffect(() => {
    if (!known && entry && shown) onResolve?.(entry)
  }, [entry, known, shown, onResolve])
  const [broken, fail] = useState(false)
  const Icon = item.kind === 'image' ? ImageIcon : item.kind === 'video' ? Film : AudioLines
  if (entry && !broken && shown && item.kind === 'video')
    return (
      <>
        <video muted playsInline preload="metadata" src={firstFrame(source.contentUrl(entry))} onError={() => fail(true)} />
        <Play className="thumb-play" />
      </>
    )
  if (entry && !broken && shown)
    return (
      <img
        alt={item.path}
        draggable={false}
        loading="lazy"
        src={source.contentUrl(entry)}
        onError={() => fail(true)}
      />
    )
  return <Icon />
}

/** Paint the opening frame without playing the clip. */
export const firstFrame = (url: string) => url + '#t=0.001'

export function MediaPreview({ item, url, still }: { item: SeedRef; url: string; still?: boolean }) {
  const [failed, fail] = useState(false)
  if (failed) return <small role="alert">当前环境无法预览这个文件。</small>
  if (item.kind === 'image') return <img src={url} alt={item.path} onError={() => fail(true)} />
  if (still)
    return item.kind === 'video' ? <video muted playsInline preload="metadata" src={firstFrame(url)} onError={() => fail(true)} /> : <AudioLines />
  const props = {
    controls: true,
    src: url,
    preload: 'metadata',
    onError: () => fail(true),
    'aria-label': item.path,
  }
  return item.kind === 'video' ? <video {...props} playsInline /> : <audio {...props} />
}

export function ReferenceGallery({
  items,
  index,
  select,
  close,
  insert,
  actions,
  focusOnOpen,
  children,
}: {
  items: SeedRef[]
  index: number
  select: (index: number) => void
  close: () => void
  insert?: () => void
  actions?: React.ReactNode
  focusOnOpen?: boolean
  children: React.ReactNode
}) {
  const item = items[index]
  const gallery = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (focusOnOpen) gallery.current?.focus({ preventScroll: true })
  }, [focusOnOpen])
  const step = (delta: number) => select((index + delta + items.length) % items.length)
  return (
    <div
      className="seed-snapshot seed-live-preview"
      ref={gallery}
      tabIndex={0}
      aria-label="参考素材预览"
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('audio,video') || e.altKey || e.ctrlKey || e.metaKey) return
        if (e.key === 'Escape') close()
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1)
        else return
        e.stopPropagation()
        e.preventDefault()
      }}
    >
      <div className="seed-row">
        {items.length > 1 && (
          <div className="seed-step">
            <button type="button" aria-label="上一份素材" onClick={() => step(-1)}>
              <ChevronLeft />
            </button>
            <small>
              {index + 1} / {items.length}
            </small>
            <button type="button" aria-label="下一份素材" onClick={() => step(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
        <span title={item.path} aria-live="polite">
          {referenceName(items, index)}
        </span>
        {actions}
        {insert && (
          <button type="button" onClick={insert}>
            @ 引用
          </button>
        )}
        <button type="button" aria-label="关闭参考预览" onClick={close}>
          <X />
        </button>
      </div>
      {children}
      {item.purpose && <small className="seed-ref-purpose">{item.purpose}</small>}
    </div>
  )
}

export function ReferencePreview({
  item,
  known,
  base = '',
  still,
}: {
  item: SeedRef
  known?: Entry
  base?: string
  still?: boolean
}) {
  const entry = useLiveEntry(item, base, known)
  const verified = useVerifiedEntry(entry, item.expectedHash)
  return (
    <>
      {entry === null ? (
        <small>未找到参考原件，请重新选择。</small>
      ) : !entry ? (
        <small>读取素材…</small>
      ) : item.expectedHash && !verified ? (
        <small>
          {verified === false ? '原件已改变或无法核对，请从成品的生成来源查看历史快照。' : '核对原件…'}
        </small>
      ) : (
        <MediaPreview item={item} url={source.contentUrl(entry)} still={still} />
      )}
    </>
  )
}

interface PeekSource { base?: string; /** Archived bytes, shown instead of the live file. */ snapshots?: (path: string) => string | undefined }
/** Show the reference under the pointer at a readable size. The panel ignores the pointer,
 * so it never covers what the user is reaching for. */
export function useReferencePeek(refs: SeedRef[], images?: Map<string, Entry>, from: PeekSource = {}) {
  const [target, set] = useState<{ path: string; anchor: Element }>()
  const item = target && refs.find((r) => r.path === target.path)
  return {
    peek: (path: string, anchor: Element) => set((old) => (old?.path === path && old.anchor === anchor ? old : { path, anchor })),
    unpeek: () => set(undefined),
    panel: item && <Peek key={target.path} item={item} name={referenceName(refs, refs.indexOf(item))} known={images?.get(referenceKey(item))} anchor={target.anchor} {...from} />,
  }
}
function Peek({ item, name, known, anchor, base, snapshots }: { item: SeedRef; name: string; known?: Entry; anchor: Element } & PeekSource) {
  const url = snapshots?.(item.path)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = panel.current!
    el.showPopover?.()
    const place = () => {
      const rect = anchor.getBoundingClientRect(), gap = 6, edge = 8
      const { offsetWidth: w, offsetHeight: h } = el
      const below = rect.top < h + gap + edge && innerHeight - rect.bottom > rect.top
      const top = below ? rect.bottom + gap : rect.top - gap - h
      el.style.visibility = anchor.isConnected ? 'visible' : 'hidden'
      el.style.left = Math.round(Math.max(edge, Math.min(rect.left + rect.width / 2 - w / 2, innerWidth - w - edge))) + 'px'
      el.style.top = Math.round(Math.max(edge, Math.min(top, innerHeight - h - edge))) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    return () => observer.disconnect()
  }, [anchor])
  return (
    <div ref={panel} popover="manual" role="tooltip" className="ref-peek">
      <div>{url ? <MediaPreview item={item} url={url} still />
        : snapshots ? item.kind === 'image' ? <ImageIcon /> : item.kind === 'video' ? <Film /> : <AudioLines />
          : <ReferencePreview item={item} known={known} base={base} still />}</div>
      <small>{name}</small>
    </div>
  )
}
