import { useEffect, useState, type RefObject } from 'react'

/** What must stay in front of the page: modal dialogs, and panels, menus and previews outside the page flow. */
const ABOVE = 'dialog:modal, :popover-open, .canvas-menu, .agent-image-peek'
/** A page that is slow to draw must not keep the panel covered. */
const PATIENCE = 300

/** The page is a native view drawn above every element. While something reaches over it, the view steps aside
 * and a picture of the page takes its place. */
export function useBrowserStill(area: RefObject<HTMLElement | null>, picture: () => Promise<string | null>) {
  const over = useSomethingAbove(area)
  const [aside, setAside] = useState(false), [still, setStill] = useState<string>()
  useEffect(() => {
    if (!over) {
      setAside(false)
      // The view needs a moment to be back in front of its picture.
      const timer = setTimeout(() => setStill(undefined), 200)
      return () => clearTimeout(timer)
    }
    let on = true
    const taken = picture().then(async src => { if (src) await Object.assign(new Image(), { src }).decode(); return src }).catch(() => null)
    const late = new Promise<null>(ok => setTimeout(ok, PATIENCE, null))
    void Promise.race([taken, late]).then(src => { if (on) { setStill(src ?? undefined); setAside(true) } })
    // Late is still better than an empty page.
    void taken.then(src => { if (on && src) setStill(src) })
    return () => { on = false }
  }, [over, picture])
  return { aside, still }
}

function useSomethingAbove(area: RefObject<HTMLElement | null>) {
  const [over, setOver] = useState(false)
  useEffect(() => {
    const watched = new Set<Element>()
    const check = () => {
      const found = [...document.querySelectorAll(ABOVE)]
      for (const el of watched) if (!found.includes(el)) { sizes.unobserve(el); watched.delete(el) }
      for (const el of found) if (!watched.has(el)) { sizes.observe(el); watched.add(el) }
      setOver(found.some(el => {
        // A modal dialog dims everything behind it, wherever it is.
        if (el.matches('dialog:modal')) return true
        const box = area.current?.getBoundingClientRect()
        if (!box) return false
        const r = el.getBoundingClientRect()
        return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top
      }))
    }
    const sizes = new ResizeObserver(check)
    if (area.current) sizes.observe(area.current)
    const observer = new MutationObserver(check)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    // Popovers open without changing the document. The event does not bubble.
    document.addEventListener('toggle', check, true)
    check()
    return () => { sizes.disconnect(); observer.disconnect(); document.removeEventListener('toggle', check, true) }
  }, [area])
  return over
}
