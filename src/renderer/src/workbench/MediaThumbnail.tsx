import { memo, useEffect, useRef, useState } from 'react'
import { Film, ImageIcon } from 'lucide-react'
import { browserPlayable, entryRevision, type Entry } from '@core/types'
import { directorySource as source } from '../sources/runtime'

const blank = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='

type Props = { entry: Entry; edge?: number }

export const MediaThumbnail = memo(function MediaThumbnail({ entry, edge = 128 }: Props) {
  return <Poster key={entryRevision(entry) + ':' + edge} entry={entry} edge={edge} />
}, (a, b) => a.edge === b.edge && entryRevision(a.entry) === entryRevision(b.entry))

function Poster({ entry, edge }: Required<Props>) {
  const ref = useRef<HTMLImageElement>(null)
  const [poster, setPoster] = useState<string | null>(blank)
  useEffect(() => {
    const controller = new AbortController()
    let url: string | undefined
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      observer.disconnect()
      try {
        const blob = await source.thumbnail(entry, edge, controller.signal)
        if (controller.signal.aborted) return
        if (blob) {
          url = URL.createObjectURL(blob)
          setPoster(url)
        } else if (browserPlayable(entry.name) && entry.fileType === 'image' &&
            (!source.remoteThumbnails || entry.size <= 512 * 1024)) {
          setPoster(source.contentUrl(entry))
        } else setPoster(null)
      } catch {
        if (!controller.signal.aborted) setPoster(null)
      }
    }
    // Skip rows that only crossed the viewport during a fast scroll.
    const observer = new IntersectionObserver(([row]) => {
      clearTimeout(timer)
      if (row.isIntersecting) timer = setTimeout(load, 70)
    }, { rootMargin: '100px' })
    observer.observe(ref.current!)
    return () => {
      controller.abort()
      clearTimeout(timer)
      observer.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [entry, edge])
  if (poster === null) {
    if (entry.fileType === 'video' && !source.remoteThumbnails && browserPlayable(entry.name))
      return <video muted preload="metadata" src={source.contentUrl(entry)} />
    return entry.fileType === 'video' ? <Film color="#9666dd" /> : <ImageIcon color="#378c87" />
  }
  return <img ref={ref} src={poster} decoding="async" alt=""
    // Safari may call the placeholder itself broken. The picture has not even been asked for then.
    onError={() => { if (poster !== blank) setPoster(null) }} />
}
