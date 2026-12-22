import { useEffect, useState, type RefObject } from 'react'
import { directorySource, host } from '../sources/runtime'
import { useUi } from '../ui/store'

/** True from the first time the element scrolls into view, so a long conversation loads only what is read. */
export function useSeen(node: RefObject<HTMLElement | null>) {
  const [seen, see] = useState(false)
  useEffect(() => {
    if (!node.current) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); see(true) } })
    observer.observe(node.current)
    return () => observer.disconnect()
  }, [node])
  return seen
}

/** A small cached picture of a project file, made once its element scrolls into view. Empty until then, null when there is none. */
export function useThumbnail(node: RefObject<HTMLElement | null>, path: string | undefined, type: string | undefined, size: number) {
  const [url, setUrl] = useState<string | null>('')
  const root = useUi((s) => s.root)
  useEffect(() => {
    setUrl('')
    if (!root || !node.current || !path || (type !== 'video' && type !== 'image')) return
    let disposed = false,
      object = ''
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || disposed) return
      observer.disconnect()
      void host
        .resolve(path)
        .then(async (r) => {
          const usable = r.inRoot && !r.hidden && r.entry?.kind === 'file' && r.entry.fileType === type
          const blob = !disposed && usable ? await directorySource.thumbnail(r.entry!, size) : null
          if (disposed) return
          if (!blob) setUrl(null)
          else {
            object = URL.createObjectURL(blob)
            setUrl(object)
          }
        })
        .catch(() => { if (!disposed) setUrl(null) })
    })
    observer.observe(node.current)
    return () => {
      disposed = true
      observer.disconnect()
      if (object) URL.revokeObjectURL(object)
    }
  }, [node, path, type, root, size])
  return url
}
