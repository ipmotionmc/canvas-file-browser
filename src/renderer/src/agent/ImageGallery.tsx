import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ImageOff, Maximize2, PanelRight, X } from 'lucide-react'
import { useT } from '../preferences/i18n'
import './imageGallery.css'

/** path is set only for real project files, which can also open in the workspace. */
export interface GalleryImage { src: string; label: string; path?: string }
const VISIBLE = 3

type Open = (path: string) => void
/** Draws the small version. The original is read unless a caller has something lighter. */
type Draw = (image: GalleryImage, fail: () => void) => ReactNode
const original: Draw = (image, fail) => <img src={image.src} alt={image.label} loading="lazy" decoding="async" draggable={false} onError={fail} />

export function ImageGallery({ images, open, most = VISIBLE, pending = [], draw = original }: { images: GalleryImage[]; open?: Open; most?: number; draw?: Draw; /** Placeholders for pictures still being made. */ pending?: ReactNode[] }) {
  const tr = useT()
  const [current, show] = useState<string | null>(null)
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set())
  if (!images.length && !pending.length) return null
  // The newest pictures matter most while a task runs. Earlier ones stay one click away.
  const visible = images.slice(-most)
  const earlier = images.length - visible.length
  return <span className="shots" data-count={visible.length + pending.length} data-made={most > VISIBLE || undefined}>
    {visible.map((image, i) => missing.has(image.src)
      ? <button key={image.src} type="button" className="shot-missing" title={image.path ?? image.label} disabled={!image.path || !open}
          onClick={() => open?.(image.path!)}><ImageOff /><span>{image.label}</span></button>
      : <button key={image.src} type="button" className="shot" title={image.label}
          aria-label={tr('全屏查看') + ' ' + image.label} onClick={() => show(image.src)}>
          {draw(image, () => setMissing(set => new Set(set).add(image.src)))}
          {!i && earlier > 0 ? <span className="shot-more">+{earlier}</span> : <span className="shot-zoom" aria-hidden><Maximize2 /></span>}
        </button>)}
    {pending}
    {current && createPortal(<ImageViewer images={images} current={current} show={show} open={open} draw={draw} />, document.body)}
  </span>
}

function ImageViewer({ images, current, show, open, draw }: { images: GalleryImage[]; draw: Draw; current: string; show: (src: string | null) => void; open?: Open }) {
  const tr = useT()
  const dialog = useRef<HTMLDialogElement>(null), strip = useRef<HTMLDivElement>(null)
  const [actual, setActual] = useState(false)
  // Keyed by source: new screenshots can arrive while one is open.
  const index = Math.max(0, images.findIndex(i => i.src === current))
  const image = images[index]
  const go = (step: number) => {
    const next = images[index + step]
    if (next) { setActual(false); show(next.src) }
  }
  useEffect(() => {
    const element = dialog.current!
    const focused = document.activeElement as HTMLElement | null
    element.showModal()
    // It is dark in every theme, so the buttons of the window have to be light, see windowFrame.ts.
    const symbols = (color?: string) => window.dispatchEvent(new CustomEvent('bohu:frame', { detail: color }))
    symbols('#eef1f4')
    return () => { symbols(); element.close(); focused?.focus({ preventScroll: true }) }
  }, [])
  useEffect(() => { strip.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [current])
  return <dialog ref={dialog} className="shot-viewer" aria-label={tr('图片预览')} onCancel={event => { event.preventDefault(); show(null) }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'ArrowLeft') go(-1)
      else if (event.key === 'ArrowRight') go(1)
    }}>
    <header>
      <span>{images.length > 1 && index + 1 + ' / ' + images.length}</span>
      <strong title={image.label}>{image.label}</strong>
      <div>
        {image.path && open && <button type="button" aria-label={tr('在工作区打开')} title={tr('在工作区打开')}
          onClick={() => { show(null); open(image.path!) }}><PanelRight /></button>}
        <button type="button" autoFocus aria-label={tr('关闭')} title={tr('关闭') + ' · Esc'} onClick={() => show(null)}><X /></button>
      </div>
    </header>
    <div className="shot-stage" data-actual={actual} onClick={event => { if (event.target === event.currentTarget) show(null) }}>
      <img key={image.src} src={image.src} alt={image.label} draggable={false}
        title={actual ? tr('适应窗口') : tr('查看原始大小')} onClick={() => setActual(!actual)} />
    </div>
    {images.length > 1 && <>
      <button type="button" className="shot-step" data-side="left" disabled={!index} aria-label={tr('上一个')} onClick={() => go(-1)}><ChevronLeft /></button>
      <button type="button" className="shot-step" data-side="right" disabled={index === images.length - 1} aria-label={tr('下一个')} onClick={() => go(1)}><ChevronRight /></button>
      <div className="shot-strip" ref={strip}>{images.map((item, i) => <button key={item.src} type="button" aria-current={i === index}
        aria-label={item.label + ' ' + (i + 1)} onClick={() => go(i - index)}>{draw(item, () => {})}</button>)}</div>
    </>}
  </dialog>
}
