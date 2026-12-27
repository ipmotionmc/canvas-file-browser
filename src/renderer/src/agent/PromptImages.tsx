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
export function ImagePeek({ src, at }: { src: string; at: { left: number; top: number } }) {
  return createPortal(<img className="agent-image-peek" src={src} alt="" aria-hidden
    style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - 288)), bottom: window.innerHeight - at.top + 8 }} />, document.body)
}

/** Pictures going with this message, small enough to tell apart at a glance. Hover shows one larger; click opens it. */
export function PromptImages({ files, cwd, open, remove }: {
  files: AgentReference[]; cwd: string | null; open: (file: AgentReference) => void; remove: (file: AgentReference) => void
}) {
  const tr = useT()
  const shown = files.flatMap(file => { const src = referenceImage(file, cwd); return src ? [{ file, src }] : [] })
  if (!shown.length) return null
  return <div className="agent-draft-images">
    {shown.map(({ file, src }) => <DraftImage key={file.path} file={file} src={src} label={tr('预览') + ' ' + file.name}
      removeLabel={tr('移除图片') + ' ' + file.name} open={() => open(file)} remove={() => remove(file)} />)}
  </div>
}

function DraftImage({ file, src, label, removeLabel, open, remove }: { file: AgentReference; src: string; label: string; removeLabel: string; open: () => void; remove: () => void }) {
  const [broken, setBroken] = useState(false), [peek, setPeek] = useState<{ left: number; top: number } | null>(null)
  return <span className="agent-draft-image" data-broken={broken || undefined}>
    <button type="button" aria-label={label} title={file.name} onClick={open} onBlur={() => setPeek(null)}
      onMouseEnter={event => { const r = event.currentTarget.getBoundingClientRect(); setPeek({ left: r.left, top: r.top }) }} onMouseLeave={() => setPeek(null)}>
      {broken ? <Icon name="file" size={16} /> : <img src={src} alt="" draggable={false} decoding="async" onError={() => setBroken(true)} />}
    </button>
    {!broken && peek && <ImagePeek src={src} at={peek} />}
    <button type="button" className="agent-draft-image-remove" aria-label={removeLabel} title={removeLabel} onClick={remove}><Icon name="close" size={10} /></button>
  </span>
}
