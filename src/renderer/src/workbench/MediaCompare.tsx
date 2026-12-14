import { useT } from '../preferences/i18n'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  ImageIcon,
  Film,
  X,
  ChevronsLeftRight,
  SquareSplitHorizontal,
} from 'lucide-react'
import { referenceName, type Provenance } from '@core/seed'
import type { Entry } from '@core/types'
import { canCompose, type OutputKind } from '@core/seedSelection'
import { directorySource } from '../sources/runtime'
import { composeMedia } from './composeMedia'
import { useSnapshotUrl } from './useSnapshotUrl'
import './compare.css'

type Asset = { name: string; kind: 'image' | 'video'; url?: string; error?: string; file?: Entry }
function asset(file: Entry): Asset & { file: Entry } {
  return {
    name: file.name,
    kind: file.fileType === 'video' ? 'video' : 'image',
    url: directorySource.contentUrl(file),
    file,
  }
}

export function SnapshotCompare({
  record,
  initialIndex,
  output,
  close,
}: {
  record: Provenance
  initialIndex: number
  output: Entry
  close: () => void
}) {
  const [index, select] = useState(initialIndex)
  const refs = record.seed.references
  // The snapshot store indexes all inputs, including audio. Never renumber them.
  const visual = refs.flatMap((ref, i) => (ref.kind === 'audio' ? [] : [i]))
  const current = visual.indexOf(index)
  const ref = refs[index]
  const state = useSnapshotUrl(record.id, index)
  if (current < 0 || ref.kind === 'audio') return null
  const step = (delta: number) => select(visual[(current + delta + visual.length) % visual.length])
  const controls =
    visual.length > 1 ? (
      <div className="snapshot-step" role="group" aria-label="切换参考快照">
        <button type="button" aria-label="上一张参考快照" onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <span aria-live="polite">
          {current + 1} / {visual.length}
        </span>
        <button type="button" aria-label="下一张参考快照" onClick={() => step(1)}>
          <ChevronRight />
        </button>
      </div>
    ) : undefined
  return (
    <Compare
      controls={controls}
      a={{ ...state, kind: ref.kind, name: referenceName(refs, index) }}
      b={asset(output)}
      close={close}
    />
  )
}

export function SelectionCompare({ files, close }: { files: Entry[]; close: () => void }) {
  return <Compare a={asset(files[0])} b={asset(files[1])} close={close} />
}

function Frame({ item }: { item: Asset }) {
  const tr = useT()
  const [failed, fail] = useState(false)
  if (item.error || failed) return <span role="alert">{item.error ?? '无法预览此文件'}</span>
  if (!item.url) return <span role="status">{tr('读取快照…')}</span>
  return item.kind === 'image' ? (
    <img draggable={false} src={item.url} alt={item.name} onError={() => fail(true)} />
  ) : (
    <video
      controls
      playsInline
      preload="metadata"
      src={item.url}
      aria-label={item.name}
      onError={() => fail(true)}
    />
  )
}

function Compare({
  a,
  b,
  close,
  controls,
}: {
  a: Asset
  b: ReturnType<typeof asset>
  close: () => void
  controls?: ReactNode
}) {
  const tr = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const canSlide = a.kind === 'image' && b.kind === 'image'
  const [sliding, showSlide] = useState(false)
  const slide = canSlide && sliding
  const [position, move] = useState(50)
  const [choice, choose] = useState<'A' | 'B' | 'both'>('B')
  const files = !a.file || choice === 'B' ? [b.file] : choice === 'A' ? [a.file] : [a.file, b.file]
  const image = canCompose('image', files)
  const video = canCompose('video', files)
  useLayoutEffect(() => {
    const el = dialog.current!
    const trigger = document.activeElement
    el.showModal()
    return () => {
      // Close before React removes the portal so the gallery keeps keyboard focus.
      el.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])
  function create(kind: OutputKind) {
    close()
    composeMedia(kind, files)
  }
  return createPortal(
    <dialog
      aria-label="素材对比"
      ref={dialog}
      className="media-compare"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <strong>{a.file ? '素材对比' : '参考与成品'}</strong>
        {canSlide && (
          <div className="compare-switch" role="group" aria-label="对比方式">
            <button type="button" aria-pressed={!slide} onClick={() => showSlide(false)}>
              <Columns2 />
              并排
            </button>
            <button type="button" aria-pressed={slide} onClick={() => showSlide(true)}>
              <SquareSplitHorizontal />
              滑动
            </button>
          </div>
        )}
        <button type="button" aria-label="关闭对比" onClick={close}>
          <X />
        </button>
      </header>
      <div className="compare-names">
        <div title={a.name}>
          <b>A</b>
          {!a.file && <small>参考快照</small>}
          <span>{a.name}</span>
        </div>
        <div title={b.name}>
          <b>B</b>
          {!a.file && <small>成品</small>}
          <span>{b.name}</span>
        </div>
      </div>
      <div className="compare-stage" data-slide={slide}>
        <div>
          <Frame key={a.url ?? a.name} item={a} />
        </div>
        <div style={slide ? { clipPath: 'inset(0 0 0 ' + position + '%)' } : undefined}>
          <Frame item={b} />
        </div>
        {slide && (
          <>
            <i style={{ left: position + '%' }}>
              <ChevronsLeftRight />
            </i>
            <input
              type="range"
              min="0"
              max="100"
              value={position}
              aria-label="对比位置"
              aria-valuetext={'A 占 ' + position + '%'}
              onChange={(e) => move(Number(e.target.value))}
              onDoubleClick={() => move(50)}
            />
          </>
        )}
      </div>
      <footer>
        {a.file ? (
          <div className="compare-switch" role="group" aria-label="选作参考">
            <span>选作参考</span>
            {(['A', 'B', 'both'] as const).map((key) => (
              <button type="button" key={key} aria-pressed={choice === key} onClick={() => choose(key)}>
                {key === 'both' ? '两份' : key}
              </button>
            ))}
          </div>
        ) : (
          (controls ?? <span>以成品为参考</span>)
        )}
        <div>
          {!image && !video && <span>当前格式仅支持预览</span>}
          {!a.file && controls && (image || video) && <span className="compare-hint">以成品为参考</span>}
          {image && (
            <button type="button" onClick={() => create('image')}>
              <ImageIcon />
              {tr('生图')}</button>
          )}
          {video && (
            <button type="button" onClick={() => create('video')}>
              <Film />
              {tr('生视频')}</button>
          )}
        </div>
      </footer>
    </dialog>,
    document.body
  )
}
