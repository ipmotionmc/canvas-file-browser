import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

/** A dialog of its own, until one of its buttons ends it. */
export function asked<T>(show: (done: (value: T) => void) => ReactNode) {
  return new Promise<T>((resolve) => {
    const previous = document.activeElement, container = document.createElement('div')
    // Inside the workbench, where its colours apply.
    ;(document.querySelector('.wb') ?? document.body).append(container)
    const root = createRoot(container)
    root.render(show((value) => {
      if (!container.isConnected) return
      container.remove()
      setTimeout(() => root.unmount())
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
      resolve(value)
    }))
  })
}
