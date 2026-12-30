import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useT } from '../preferences/i18n'
import './confirm.css'

interface Question { title: string; detail?: string; /** What the button that goes on says. */ action: string; /** Going on destroys nothing, so the button is not a warning. */ safe?: boolean }

function Confirm({ title, detail, action, safe, done }: Question & { done: (yes: boolean) => void }) {
  const tr = useT(), dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current!.showModal() }, [])
  return <dialog ref={dialog} className="wb-dialog confirm-dialog" role="alertdialog" aria-labelledby="confirm-title" aria-describedby={detail ? 'confirm-detail' : undefined}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); done(false) }} onClick={e => { if (e.target === e.currentTarget) done(false) }}>
    <div>
      <h3 id="confirm-title">{title}</h3>
      {detail && <p id="confirm-detail">{detail}</p>}
      <footer>
        {/* What cannot be undone is not one stray Enter away. */}
        <button type="button" autoFocus onClick={() => done(false)}>{tr('取消')}</button>
        <button type="button" className="confirm-go" data-safe={safe} onClick={() => done(true)}>{action}</button>
      </footer>
    </div>
  </dialog>
}

/** Asks before something that cannot be undone or needs a decision. The texts are already in the person's language. */
export function confirmed(question: Question) {
  return new Promise<boolean>(resolve => {
    const previous = document.activeElement, container = document.createElement('div')
    // Inside the workbench, where its colours apply.
    ;(document.querySelector('.wb') ?? document.body).append(container)
    const root = createRoot(container)
    root.render(<Confirm {...question} done={yes => {
      if (!container.isConnected) return
      container.remove()
      // Not while React still handles the click that ends it.
      setTimeout(() => root.unmount())
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
      resolve(yes)
    }} />)
  })
}
