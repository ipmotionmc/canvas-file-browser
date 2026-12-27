import { useState } from 'react'
import { createPortal } from 'react-dom'
import { fileTypeOf } from '@core/types'
import type { AgentReference } from '@core/agent'
import { useT } from '../preferences/i18n'
import { assetUrl } from '../sources/runtime'
import { Icon } from '../ui/Icon'
import { workspaceImage } from './workspaceImage'

/** The address of a referenced picture, when it is one the app can show. */
export function referenceImage(file: AgentReference, cwd: string | null) {
  if (!cwd || file.kind !== 'file' || fileTypeOf(file.name) !== 'image') return
  return workspaceImage(encodeURIComponent(file.path), cwd, file.name, assetUrl)?.src
}

/** A picture shown larger above what the pointer rests on. On the page itself, so the composer's edges don't cut it. */
function ImagePeek({ src, at }: { src: string; at: { left: number; top: number } }) {
  return createPortal(<img className="agent-image-peek" src={src} alt="" aria-hidden
    style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - 288)), bottom: window.innerHeight - at.top + 8 }} />, document.body)
}

/** A picture going with the message, small enough to tell apart at a glance. Hover shows it larger; click opens it. */
export function DraftImage({ file, src, open, remove }: { file: AgentReference; src: string; open: () => void; remove: () => void }) {
  const tr = useT()
  const [broken, setBroken] = useState(false), [peek, setPeek] = useState<{ left: number; top: number } | null>(null)
  return <span className="agent-draft-image" title={file.name}>
    <button type="button" aria-label={tr('预览') + ' ' + file.name} onClick={open} onBlur={() => setPeek(null)}
      onMouseEnter={event => { const r = event.currentTarget.getBoundingClientRect(); setPeek({ left: r.left, top: r.top }) }} onMouseLeave={() => setPeek(null)}>
      {broken ? <Icon name="file" size={16} /> : <img src={src} alt="" draggable={false} decoding="async" onError={() => setBroken(true)} />}
    </button>
    {!broken && peek && <ImagePeek src={src} at={peek} />}
    <button type="button" className="agent-draft-image-remove" aria-label={tr('移除图片') + ' ' + file.name} onClick={remove}><Icon name="close" size={10} /></button>
  </span>
}
