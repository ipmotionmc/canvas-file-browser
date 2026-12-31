import { Select, inOpenSelect } from '../ui/Select'
import { Popover } from '../ui/Popover'
import { AUTO_DURATION, mediaModel, offeredDefault } from '@core/mediaModels'
import { ModelButton, SettingsButton, VideoTabs } from './GenerationControls'
import { availableModels, fit, kindOf, modeOf, parametersOf, ratioLabel, ratioOf, referenceIssue, referenceLimit, rememberedSettings, rememberSettings, seedSpec, settingsOf, type Mode } from './generation'
import { MediaThumbnail } from './MediaThumbnail'
import { Price, useCapabilities } from './MediaPrice'
import { useT } from '../preferences/i18n'
import { nodeToolsPosition } from '../canvas/selectionLayout'
import { MediaActions, PageActions, type HistoryView } from './MediaActions'
import { isPage } from '@core/works'
import { useReferenceDrag } from './useReferenceDrag'
import { ShotLinkButton } from '../table/ShotResults'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  RefreshCw,
  GripHorizontal,
  Minus,
  AudioLines,
  Check,
  Columns2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Film,
  Folder,
  ImageIcon,
  LoaderCircle,
  Sparkle,
  ArrowLeftRight,
  MousePointerClick,
  Plus,
  TextQuote,
  X,
} from 'lucide-react'
import { entryRevision, type Entry } from '@core/types'
import {
  seedSchema,
  seedWork,
  generationRefs as pinnedRefs,
  kindLabel,
  nextSeedName,
  nodeName,
  nodeTitle,
  promptName,
  seedFormat,
  parseSeed,
  seedLimit,
  sourceRecordIndex,
  promptReferences,
  referenceName,
  replaceReference,
  type Seed,
  type SeedRef,
  type Provenance,
  type SeedHistory,
} from '@core/seed'
import { desktop, native, host, assetRoot, directorySource, seedHost } from '../sources/runtime'
import { engine, source } from '../App'
import type { PromptHandle } from './PromptEditor'
import { canReference, pathFrom, inputMentions } from '@core/seedSelection'
import { SnapshotCompare } from './MediaCompare'
import { useSnapshotPictures, useSnapshotUrl } from './useSnapshotUrl'
import { SeedPrompt } from './SeedPrompt'
import {
  referenceKey,
  MediaPreview,
  ReferenceGallery,
  ReferencePreview,
  ReferenceThumb,
  useReferencePeek,
  VideoReferenceHint,
} from './ReferencePreview'
import { useAgent } from '../agent/store'
import { dirOf, toast } from '../ui/ops'
import { useBack, useMobile } from '../mobile/nav'
import { useSheetDrag } from '../mobile/sheet'
import { bindComposer, composeSeed, errorText, openNode, readSeed, retryable, retryNode, unwritten } from './mediaNode'
import { useUi, type SeedDraft } from '../ui/store'
import { FileIcon, useEntries } from './Directory'
import './seeds.css'

const kinds = ['image', 'video', 'audio'] as const
const marks = { image: ImageIcon, video: Film, audio: AudioLines }
const modelLabel = (seed: Seed) => mediaModel(seed.model)?.label ?? '外部音频'
const recordTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const compactTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
async function refresh() {
  useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
  await engine?.refreshLoaded()
}
function modalKey(e: React.KeyboardEvent) {
  e.stopPropagation()
}
function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const tr = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog className="seed-sheet" ref={dialog} onKeyDown={modalKey} onClose={close} aria-label={title}>
      <header>
        <TextQuote />
        <strong>{title}</strong>
        <button aria-label={tr('关闭面板')} onClick={close}>
          <X />
        </button>
      </header>
      <div className="seed-inner">{children}</div>
    </dialog>
  )
}
function ReferenceDirectory({
  root,
  path,
  kind,
  refs,
  limit,
  replacing,
  close,
  setPath,
  onPick,
}: {
  root: string
  path: string
  kind: Seed['kind']
  limit: number
  refs: SeedRef[]
  replacing?: SeedRef
  close?: () => void
  setPath: (path: string) => void
  onPick: (entry: Entry, key: string, selected: boolean) => void
}) {
  const tr = useT()
  const items = useEntries(path)
  const files = items?.filter(
    (e) => e.kind === 'dir' || (canReference(kind, e) && (!replacing || replacing.kind === e.fileType))
  )
  return (
    <div className="seed-picker">
      <div className="seed-picker-head">
        <button type="button" disabled={path === root} onClick={() => setPath(dirOf(path))}>
          <ArrowUp />
          {pathFrom(root, path) || '工作区根目录'}
        </button>
        {close && <button type="button" aria-label={tr('收起')} title={tr('收起')} onClick={close}><X /></button>}
      </div>
      <div>
        {!files
          ? tr('正在读取…')
          : !files.length
            ? tr('此目录没有可用素材')
            : files.map((e) => {
                const key = pathFrom(assetRoot(root), e.path),
                  selected = refs.some((r) => r.path === key)
                return (
                  <button
                    type="button"
                    key={e.id}
                    aria-pressed={selected}
                    disabled={
                      e.kind === 'file' &&
                      (replacing ? selected && key !== replacing.path : !selected && refs.length >= limit)
                    }
                    onClick={() => {
                      if (e.kind === 'dir') setPath(e.path)
                      else onPick(e, key, selected)
                    }}
                  >
                    {e.fileType === 'image' || e.fileType === 'video' ? (
                      <MediaThumbnail entry={e} />
                    ) : (
                      <FileIcon entry={e} />
                    )}
                    <span>{e.name}</span>
                    {e.kind === 'dir' ? <ChevronRight /> : selected ? <Check /> : <Plus />}
                  </button>
                )
              })}
      </div>
    </div>
  )
}
function PickRefs({
  activePath,
  preview,
  root,
  mode,
  model,
  refs,
  images,
  setImages,
  picking,
  setPicking,
  adding,
  setAdding,
  change,
}: {
  activePath?: string
  preview: (path: string) => void
  root: string
  mode: Mode
  model: string
  refs: SeedRef[]
  images: Map<string, Entry>
  setImages: React.Dispatch<React.SetStateAction<Map<string, Entry>>>
  picking: boolean
  setPicking: (value: boolean) => void
  adding: boolean
  setAdding: (value: boolean) => void
  change: (refs: SeedRef[]) => void
}) {
  const tr = useT()
  const [path, setPath] = useState<string>()
  const dragged = useRef<number | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  const { peek, unpeek, panel: peeking } = useReferencePeek(refs, images)
  const frames = mode === 'frames'
  const accept = frames ? 'image' : kindOf(mode)
  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= refs.length) return
    const next = [...refs]
    next.splice(to, 0, next.splice(from, 1)[0])
    change(next)
  }
  const limit = referenceLimit(mode, model)
  const canvas = useUi((s) => s.mode === 'canvas' && !s.preview)
  useEffect(() => {
    const active = engine
    if (!picking || !canvas || !active) return
    active.pickReference = (file) => {
      const key = pathFrom(assetRoot(root), file.path)
      if (!canReference(accept, file)) {
        toast(accept === 'image' ? '请选择 PNG、JPEG 或 WebP 图片' : '请选择支持的图片、MP4/MOV 视频或 MP3/WAV 音频')
        return
      }
      if (!refs.some((r) => r.path === key) && refs.length < limit) {
        const next = [...refs, { path: key, kind: file.fileType as Seed['kind'] }]
        const issue = referenceIssue(mode, next, model)
        if (issue) return toast(tr(issue))
        setImages((old) => new Map(old).set(key, file))
        change(next)
      }
      setPicking(false)
    }
    return () => {
      active.pickReference = undefined
    }
  }, [canvas, picking, refs, change, setPicking, accept, mode, root, limit])
  if (picking) return <div className="seed-row seed-picker-row">
    <button type="button" aria-pressed="true" onClick={() => setPicking(false)}><X />{tr('取消点选')}</button>
    <small>{tr('点选画布上的素材')}</small>
  </div>
  const browse = () => { setAdding(false); setPath(root) }
  const open = () => { if (canvas) setAdding(!adding); else if (path) setPath(undefined); else browse() }
  const addButton = (label: string, disabled = refs.length >= limit) => <button ref={add} type="button" className="gen-add" disabled={disabled}
    aria-label={tr(label)} title={tr(label)} aria-haspopup={canvas ? 'menu' : undefined} aria-expanded={canvas ? adding : !!path} onClick={open}>
    <Plus />{frames && <span>{tr(label)}</span>}
  </button>
  const names = [tr('首帧'), tr('尾帧')]
  return (
    <>
      <div className="gen-refs" data-frames={frames} onScroll={unpeek}>
        {refs.map((r, i) => (
          <Fragment key={r.path}>
            {frames && i === 1 && <button type="button" className="gen-swap" title={tr('交换首尾帧')} aria-label={tr('交换首尾帧')} onClick={() => reorder(1, 0)}><ArrowLeftRight /></button>}
            <div
              className="seed-ref"
              data-label={frames ? names[i] : undefined}
              draggable
              tabIndex={0}
              onDragStart={(e) => {
                dragged.current = i
                unpeek()
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', r.path)
              }}
              onDragOver={(e) => {
                if (dragged.current !== null) e.preventDefault()
              }}
              onDragEnd={() => {
                dragged.current = null
              }}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                if (dragged.current !== null) reorder(dragged.current, i)
                dragged.current = null
              }}
              onKeyDown={(e) => {
                if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                  e.preventDefault()
                  reorder(i, i + (e.key === 'ArrowLeft' ? -1 : 1))
                }
              }}
            >
              <button
                type="button"
                className="seed-thumb"
                aria-pressed={activePath === r.path}
                onKeyDown={(e) => {
                  if (e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                  e.preventDefault()
                  const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + refs.length) % refs.length
                  e.currentTarget
                    .closest('.gen-refs')
                    ?.querySelectorAll<HTMLButtonElement>('.seed-thumb')
                    [next]?.focus()
                  if (refs.length > 1) preview(refs[next].path)
                }}
                aria-label={tr('预览') + ' ' + r.path}
                onMouseEnter={(e) => peek(r.path, e.currentTarget)}
                onMouseLeave={unpeek}
                onClick={() => { unpeek(); preview(r.path) }}
              >
                <ReferenceThumb
                  item={r}
                  known={images.get(referenceKey(r))}
                  onResolve={(entry) => setImages((old) => new Map(old).set(referenceKey(r), entry))}
                />
              </button>
              <button type="button" className="gen-remove" aria-label={tr('移除') + ' ' + r.path} onClick={() => change(refs.filter((v) => v !== r))}>
                <span>{i + 1}</span><X />
              </button>
            </div>
          </Fragment>
        ))}
        {frames ? refs.length < 2 && addButton(refs.length ? '尾帧' : '首帧') : addButton('添加参考素材')}
        {frames && !refs.length && <span className="gen-slot">{tr('尾帧')}</span>}
        {!refs.length && <small>{tr({ image: '可添加参考图，也可以只写描述', video: '可添加图片、视频或音频作参考', frames: '画面从首帧开始，尾帧可选', audio: '可参考人声、视频或一张图片' }[mode])}</small>}
      </div>
      {peeking}
      {adding && canvas && <Popover anchor={add} close={() => setAdding(false)} className="gen-menu gen-sources" label={tr('添加参考素材')} role="menu">
        <button type="button" role="menuitem" onClick={() => { setAdding(false); setPath(undefined); setPicking(true) }}><MousePointerClick />{tr('从画布点选')}</button>
        <button type="button" role="menuitem" onClick={browse}><Folder />{tr('从项目目录选')}</button>
      </Popover>}
      {path && (
        <ReferenceDirectory
          root={root}
          path={path}
          kind={accept}
          limit={limit}
          refs={refs}
          setPath={setPath}
          close={() => setPath(undefined)}
          onPick={(e, key, selected) => {
            const next = selected ? refs.filter((r) => r.path !== key) : [...refs, { path: key, kind: e.fileType as Seed['kind'] }]
            const issue = selected ? undefined : referenceIssue(mode, next, model)
            if (issue) return toast(tr(issue))
            if (!selected) setImages((old) => new Map(old).set(key, e))
            change(next)
            if (next.length >= limit) setPath(undefined)
          }}
        />
      )}
    </>
  )
}
function canSubmit(caps: ReturnType<typeof useCapabilities>, kind: Seed['kind'], refs: SeedRef[], model: string) {
  if (!mediaModel(model) || (caps?.models && !caps.models.includes(model))) return false
  return caps?.[kind] && (kind !== 'video' || !refs.length || caps.references)
}
/** The tallest the writing area grows before it scrolls. Same value as in seeds.css. */
const promptHeight = 200
function useComposerPosition(
  panel: React.RefObject<HTMLElement | null>,
  active: boolean,
  anchor: SeedDraft['anchor'],
  placeholder: React.RefObject<HTMLDivElement | null>,
  kind: Seed['kind'],
  ratio: string,
  focus: boolean
) {
  const pinned = useRef<{ x: number; y: number } | undefined>(undefined)
  const grip = useRef<{ x: number; y: number } | undefined>(undefined)
  useEffect(() => {
    if (!active) return
    const el = panel.current!,
      surface = el.parentElement!
    const slot = anchor?.preview(kind, ratio)
    const ghost = placeholder.current
    // Choose the side for a full prompt, so the editor never jumps across its card while someone types.
    const fullHeight = () => el.offsetHeight + promptHeight - Math.min(promptHeight, el.querySelector<HTMLElement>('.cm-scroller')?.offsetHeight ?? promptHeight)
    if (anchor && slot && !pinned.current) anchor.reveal(slot, fullHeight())
    const follow = () => {
      const point = anchor?.screen(slot)
      if (ghost) {
        ghost.hidden = !point || point.w < 18 || point.h < 18
        if (point && !ghost.hidden) {
          const bounds = [point.x, point.y, point.w, point.h].map(Math.round)
          const key = bounds.join(',')
          if (ghost.dataset.bounds !== key) {
            ghost.dataset.bounds = key
            ghost.style.transform = 'translate3d(' + bounds[0] + 'px,' + bounds[1] + 'px,0)'
            ghost.style.width = bounds[2] + 'px'
            ghost.style.height = bounds[3] + 'px'
          }
        }
      }
      const center = point && !anchor?.beside ? point.x + point.w / 2 : surface.clientWidth / 2
      let left = center - el.offsetWidth / 2
      let top = (surface.clientHeight - el.offsetHeight) / 2
      if (point) {
        const below = point.y + point.h + 14,
          above = point.y - el.offsetHeight - 14
        const right = point.x + point.w + 14,
          before = point.x - el.offsetWidth - 14
        if (anchor?.beside) top = surface.clientHeight - el.offsetHeight - 76
        else if (below + fullHeight() <= surface.clientHeight - 60) top = below
        else if (point.y - fullHeight() - 14 >= 10) top = above
        else if (below + el.offsetHeight <= surface.clientHeight - 60) top = below
        else if (above >= 10) top = above
        else if (before >= 10 || right + el.offsetWidth <= surface.clientWidth - 10)
          left = before >= 10 ? before : right
        else top = point.y + point.h / 2 < surface.clientHeight / 2 ? below : above
      }
      left = pinned.current?.x ?? left
      top = pinned.current?.y ?? top
      const x = Math.max(10, Math.min(surface.clientWidth - el.offsetWidth - 10, left))
      const y = Math.max(10, Math.min(surface.clientHeight - el.offsetHeight - 60, top))
      const position = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)'
      if (el.style.transform !== position) el.style.transform = position
    }
    const unsubscribe = anchor ? engine?.subscribePaint(follow) : undefined
    const observer = new ResizeObserver(follow)
    observer.observe(surface)
    observer.observe(el)
    follow()
    if (focus && !el.contains(document.activeElement))
      el.querySelector<HTMLElement>('.seed-editor .cm-content')?.focus({ preventScroll: true })
    return () => {
      unsubscribe?.()
      observer.disconnect()
    }
  }, [active, anchor, panel, placeholder, kind, ratio, focus])
  return {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0) return
      const rect = panel.current!.getBoundingClientRect()
      grip.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: React.PointerEvent) {
      if (!grip.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      const el = panel.current!,
        rect = el.parentElement!.getBoundingClientRect()
      pinned.current = { x: e.clientX - rect.left - grip.current.x, y: e.clientY - rect.top - grip.current.y }
      const x = Math.max(10, Math.min(rect.width - el.offsetWidth - 10, pinned.current.x))
      const y = Math.max(10, Math.min(rect.height - el.offsetHeight - 60, pinned.current.y))
      el.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)'
    },
    onLostPointerCapture() {
      grip.current = undefined
    },
  }
}

/** The prompt box of an unfinished node. It has one action: generate. Leaving it keeps what was written in the
 * node, and a node nobody wrote in disappears. */
export function SeedComposer({ draft, visible, setup }: { draft: SeedDraft; visible: boolean; /** Opens the generation service settings, where there are any. */ setup?: () => void }) {
  const tr = useT()
  const { dir, initial, inputs = [], anchor } = draft
  const editPath = draft.editPath
  const editing = editPath ? initial : undefined
  const siblings = useEntries(dir)
  const [customName, setName] = useState<string | undefined>(
    draft.tablePath ? initial?.outputName.replace(/\.[^.]+$/, '') : undefined
  )
  const [picking, setPicking] = useState(false)
  const [options, showOptions] = useState(false)
  const [choosing, showModels] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const close = () => useUi.getState().set({ seedDraft: null })
  const root = useUi((s) => s.root)!
  const [mode, setMode] = useState<Mode>(initial ? modeOf(initial) : draft.kind ?? 'image')
  const kind = kindOf(mode)
  const [adding, showAdding] = useState(false)
  const [allSettings, setAllSettings] = useState(() => {
    const saved = rememberedSettings()
    return initial ? { ...saved, [initial.kind]: settingsOf(initial, saved[initial.kind]) } : saved
  })
  const settings = allSettings[kind]
  const ratio = ratioOf(mode, settings)
  // Two changes can land before the next render, so each one builds on the latest state.
  const changeSettings = (patch: Partial<typeof settings>) => setAllSettings((old) => ({ ...old, [kind]: fit({ ...old[kind], ...patch }) }))
  const model = mediaModel(settings.model)
  const editor = useRef<PromptHandle>(null)
  const [prompt, setPrompt] = useState(initial?.prompt ?? inputMentions(inputs))
  const [refs, setRefs] = useState<SeedRef[]>(initial?.references ?? inputs.map((input) => input.ref))
  const [replaceDir, browse] = useState<string>()
  const [removing, remove] = useState<string>()
  const removeIndex = refs.findIndex((r) => r.path === removing)
  const hits = removeIndex < 0 ? [] : promptReferences(prompt, refs).filter((m) => m.index === removeIndex)
  const [previewPath, showPreview] = useState<string>()
  const preview = refs.find((r) => r.path === previewPath)
  const togglePreview = (path: string) => showPreview((old) => (old === path ? undefined : path))
  const [images, setImages] = useState(
    () =>
      new Map<string, Entry>(inputs.map((i) => [i.ref.path, i.entry]))
  )
  const capabilities = useCapabilities()
  // A new draft starts on a model the service offers: PixVerse V7 where it has a key, else its backup.
  useEffect(() => {
    const offered = capabilities?.models
    if (!initial && offered && kind !== 'audio' && !offered.includes(settings.model)) changeSettings({ model: offeredDefault(kind, offered) })
  }, [capabilities?.models, kind, settings.model])
  const configured = capabilities?.[kind]
  const ready = canSubmit(capabilities, kind, refs, settings.model)
  const accept = mode === 'frames' ? 'image' : kind
  const limit = referenceLimit(mode, settings.model)
  const videoLimits = model?.clipPixels ?? (kind === 'video' ? capabilities?.referenceVideo : undefined)
  const [error, report] = useState(''),
    [busy, setBusy] = useState(false)
  const canvas = useUi((s) => s.mode === 'canvas' && !s.preview)
  const freeLayout = useUi((s) => s.layoutEdit.active)
  const placeholder = useRef<HTMLDivElement>(null)
  const expanded = visible && !picking
  // Opened by a click on its card, it leaves the canvas alone until someone starts to write.
  const [engaged, engage] = useState(draft.focus !== false)
  const card = useMemo(() => (canvas && editPath ? engine?.seedNode(editPath) : undefined), [canvas, editPath])
  const placement = editing ? card : canvas && freeLayout ? anchor : undefined
  const move = useComposerPosition(panel, expanded, placement, placeholder, kind, ratio, draft.focus !== false)
  const attach = (ref: SeedRef, file: Entry) => {
    setRefs((old) => [...old, ref])
    setImages((old) => new Map(old).set(ref.path, file))
  }
  useReferenceDrag(canvas && expanded && engaged && !busy && !replaceDir && !removing ? engine : null, panel, (file) => {
    if (!canReference(accept, file))
      return toast(accept === 'image' ? '这里只支持 PNG、JPEG 或 WebP 图片' : tr('不支持这种参考格式'))
    const path = pathFrom(assetRoot(root.path), file.path)
    const existing = refs.find((r) => r.path === path)
    if (!existing && refs.length >= limit) return toast('最多可添加 ' + limit + ' 份参考素材')
    if (path.includes('」')) return toast('此文件名不能插入提示词，请用「从画布选」添加参考')
    const ref = existing ?? { path, kind: file.fileType as Seed['kind'] }
    const issue = existing ? undefined : referenceIssue(mode, [...refs, ref], settings.model)
    if (issue) return toast(tr(issue))
    if (!editor.current?.insert(ref)) return
    if (!existing) attach(ref, file)
    showPreview(undefined)
    showModels(false)
    showOptions(false)
    report('')
  }, () => { void settle() })
  useEffect(() => {
    const active = engine
    if (!canvas || !active || !expanded || !refs.length) return
    const prefix = assetRoot(root.path).replaceAll('\\', '/').replace(/\/$/, '') + '/'
    const labels = new Map<string, string>()
    refs.forEach((r, i) => {
      if (!r.expectedHash) labels.set(prefix + r.path, '@' + referenceName(refs, i))
    })
    const slot = placement?.preview(kind, ratio)
    // References taken over from a result are joined while the originals are still the same.
    const generationRefs = pinnedRefs(refs)
    const pinned = generationRefs && { id: '', path: dir + '/', name: '', kind: 'file' as const, size: 0, mtime: 0, generationRefs }
    active.draftReferences = { labels, pinned, target: placement && (() => placement.screen(slot)) }
    return () => {
      active.draftReferences = undefined
    }
  }, [expanded, canvas, root.path, dir, refs, placement, kind, ratio])
  useEffect(() => {
    if (!visible || picking) return
    const target = error
      ? '[role=alert]'
      : removing
        ? '.seed-removal'
        : replaceDir
          ? '.seed-picker'
          : preview
            ? '.seed-live-preview'
            : undefined
    if (target) panel.current?.querySelector(target)?.scrollIntoView({ block: 'nearest' })
  }, [visible, picking, error, removing, replaceDir, preview])
  useEffect(() => {
    if (!visible) return
    const escape = (e: KeyboardEvent) => {
      if (inOpenSelect(e) || e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open],.canvas-menu-layer'))
        return
      if (
        !picking &&
        !panel.current?.contains(e.target as Node) &&
        e.target !== document.getElementById('stage') &&
        e.target !== document.body
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (panel.current?.querySelector('.seed-mentions')) {
        editor.current?.dismiss()
      } else if (adding) showAdding(false)
      else if (choosing) showModels(false)
      else if (options) showOptions(false)
      else if (picking) setPicking(false)
      else if (removing) remove(undefined)
      else if (replaceDir) browse(undefined)
      else if (preview) showPreview(undefined)
      else void settle()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  })
  const extension = kind === 'audio' ? '.' + settings.size
    : initial?.kind === kind
      ? initial.outputName.slice(initial.outputName.lastIndexOf('.'))
      : kind === 'image'
        ? '.png'
        : '.mp4'
  const Mark = marks[kind]
  // A renamed node gives its result the new name as well.
  const outputName = editing && nodeTitle(editPath!.split(/[/\\]/).at(-1)!) + extension
  const names = siblings ?? []
  const autoName = nodeName(tr(kindLabel[kind]), promptName(prompt), names)
  const nameIn = (entries: Pick<Entry, 'name'>[]) => {
    const own = customName?.trim().replace(/\.(seed\.json|png|jpe?g|webp|mp4|mp3|wav|m4a)$/i, '')
    if (own) return nodeName(tr(kindLabel[kind]), own, entries)
    return initial && !editing ? nextSeedName(initial.outputName, entries) : nodeName(tr(kindLabel[kind]), promptName(prompt), entries)
  }
  // Settings alone do not make a node worth keeping. They are remembered for the next one.
  const written = JSON.stringify([prompt.trim(), refs, customName, initial && [mode, settings]])
  const [opened] = useState(written)
  const empty = !prompt.trim() && !refs.length
  const build = (submit: boolean, entries: Pick<Entry, 'name'>[]) => {
    if (removeIndex >= 0) throw Error('请先确认是否移除参考素材')
    if (Array.from(prompt.matchAll(/@「([^」]+)」/g)).some((m) => !refs.some((r) => r.path === m[1])))
      throw Error('提示词引用了已移除的素材，请重新添加或删除引用。')
    // Pictures can be gathered first and described later.
    const text = prompt.trim() || (submit ? '' : refs.map((r) => '@「' + r.path + '」').join(' '))
    if (!text) throw Error(tr('请填写提示词'))
    if (submit && mode === 'frames' && !refs.length) throw Error('请先添加首帧图片。')
    if (submit && mode === 'video' && !model?.infersTask && refs.length && !refs.some((r) => r.kind !== 'audio'))
      throw Error('参考视频至少需要一张图片或一段视频。')
    const name = nameIn(entries)
    if (!editing && (/[\\/:]/.test(name) || name.startsWith('.') || name.length > 180)) throw Error('名称不能包含路径符号，也不能太长。')
    const data = seedSchema.safeParse({
      format: seedFormat,
      version: 1,
      seedId: editing && !draft.retry ? editing.seedId : crypto.randomUUID(),
      tableSource: initial?.tableSource,
      kind,
      model: settings.model,
      outputName: editing ? outputName : name + extension,
      prompt: text,
      references: refs,
      parameters: parametersOf(mode === 'frames' && !refs.length ? 'video' : mode, settings, refs.length),
    })
    if (!data.success) throw Error('请检查参考类型、数量、用途和生成参数。')
    return data.data
  }
  const [submitting, setSubmitting] = useState(false)
  const running = useRef<Promise<boolean>>(undefined)
  /** True once the box has closed. Two callers at the same time share one save. */
  const once = (action: () => Promise<boolean>) =>
    (running.current ??= action().finally(() => { running.current = undefined }))
  const save = (submit: boolean) => once(async () => {
    setSubmitting(submit)
    setBusy(true)
    report('')
    const sessionId = useAgent.getState().activeId
    rememberSettings(allSettings)
    try {
      const data = build(submit, editing ? [] : await directorySource.list(dir))
      const path = !editing ? await seedHost.save(dir, data)
        : draft.retry ? await seedHost.renew!(editPath!, editing, data)
        : await seedHost.update(editPath!, editing, data)
      let failure = ''
      if (submit) {
        try {
          await seedHost.submit(path, data, sessionId)
        } catch (e) {
          failure = tr('没有开始生成，提示词已保留。') + tr(errorText(e))
        }
      }
      if (useUi.getState().seedDraft !== draft) return true
      close()
      const state = useUi.getState()
      state.set({ ...(draft.tablePath ? {} : { preview: null }), refresh: state.refresh + 1 })
      if (!editing && !draft.tablePath && state.mode === 'canvas') await engine?.afterCreate(dir, path, anchor, !submit)
      else await engine?.refresh([dir])
      if (failure) toast(failure, { kind: 'bad', goto: path })
      // On the canvas the node itself shows what happened.
      else if (state.mode !== 'canvas' || draft.tablePath)
        toast(tr(submit ? '已开始生成' : '已保存到画布'), { kind: 'ok', goto: path })
      return true
    } catch (e) {
      report(tr(errorText(e)))
      return false
    } finally {
      setSubmitting(false)
      setBusy(false)
    }
  })
  const settle = () => {
    if (running.current) return running.current
    // Clearing a saved prompt is not a way to delete it, so the node keeps what it had.
    if (empty || written === opened) {
      if (!initial) rememberSettings(allSettings)
      close()
      return Promise.resolve(true)
    }
    return save(false).then((closed) => {
      stuck.current = closed ? undefined : written
      return closed
    })
  }
  const sheet = useMobile(), putAway = useCallback(() => { if (stuck.current === latest.current.written) close(); else void latest.current.settle() }, [])
  useBack(sheet && visible && !picking, putAway)
  useSheetDrag(panel, putAway, sheet && expanded)
  // A second click closes the box even when what was written could not be saved.
  const stuck = useRef<string>(undefined)
  const latest = useRef({ settle, written })
  useLayoutEffect(() => { latest.current = { settle, written } })
  useEffect(() => bindComposer({
    settle: () => latest.current.settle(),
    covers: ({ x, y }) => {
      const r = placeholder.current?.hidden === false ? placeholder.current.getBoundingClientRect() : undefined
      return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    },
  }), [])
  // Moving on by keyboard, deleting or renaming the node also puts its prompt box away.
  const selected = useUi((s) => s.selected?.path)
  const renaming = useUi((s) => s.renaming?.path)
  const followed = useRef(false)
  useEffect(() => {
    if (!canvas || !editPath) return
    if (selected === editPath && renaming !== editPath) followed.current = true
    else if (followed.current && !picking) void latest.current.settle()
  }, [canvas, editPath, selected, renaming, picking])
  // A recording or picture the user made elsewhere can fill the node instead.
  const existing = editing && siblings?.find((e) => e.name === outputName)
  const adopt = () => once(async () => {
    setBusy(true)
    try {
      const data = build(false, [])
      const path = draft.retry ? await seedHost.renew!(editPath!, editing!, data) : await seedHost.update(editPath!, editing!, data)
      await seedHost.attach(path, data)
      close()
      await refresh()
      return true
    } catch (e) {
      report(tr(errorText(e)))
      return false
    } finally { setBusy(false) }
  })
  return (
    <>
      {expanded && placement && !editing && (
        <div ref={placeholder} className="seed-placement" data-kind={kind} aria-hidden="true" hidden>
          <span>
            <Mark />
            {kindLabel[kind]}
            {kind !== 'audio' && ' · ' + tr(ratioLabel(ratio))}
          </span>
        </div>
      )}
      <aside
        ref={panel}
        hidden={!visible}
        className="seed-composer seed-inner"
        aria-label={tr(kindLabel[kind]) + ' · ' + tr('提示词')}
        onFocusCapture={() => engage(true)}
        onKeyDown={modalKey}
      >
        <form
          className="seed-form"
          inert={busy}
          onKeyDownCapture={(e) => {
            if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              if (ready) void save(true)
            }
          }}
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) void save(true)
          }}
        >
          {sheet ? <div className="seed-grip sheet-handle" /> : <div className="seed-grip" title={tr('拖动输入框')} {...move}>
            <GripHorizontal />
          </div>}
          <header className="gen-head">
          <b className="gen-kind"><Mark />{tr(kindLabel[kind])}</b>
          {kind === 'video' && <VideoTabs mode={mode} refs={refs} model={settings.model} choose={(next) => {
            setMode(next)
            showOptions(false)
            showModels(false)
            report('')
            requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('.seed-editor .cm-content')?.focus())
          }} />}
          <label className="gen-name" title={dir}>
            {editPath ? <span>{nodeTitle(editPath.split(/[/\\]/).at(-1)!)}</span> :
              <input name="seed-file-name" aria-label={tr('名称')} title={tr('名称')} placeholder={initial ? nextSeedName(initial.outputName, names) : autoName}
                value={customName ?? ''} spellCheck={false} onChange={(e) => setName(e.target.value)} />}
          </label>
          <button
            type="button"
            className="seed-cancel"
            disabled={busy}
            title={tr('关闭，内容会留在节点里')}
            aria-label={tr('关闭')}
            onClick={() => { if (stuck.current === written) close(); else void settle() }}
          >
            <X />
          </button>
          </header>
          <div className="seed-fields">
            {replaceDir && preview ? (
              <>
                <div className="seed-row seed-picker-row seed-substitute">
                  <b>{tr('替换')}{referenceName(refs, refs.indexOf(preview))}</b>
                  <button type="button" onClick={() => browse(undefined)}>
                    {tr('取消替换')}</button>
                </div>
                <small>选择同类型素材，提示词中的引用将一起更新。</small>
                <ReferenceDirectory
                  root={root.path}
                  path={replaceDir}
                  kind={accept}
                  limit={limit}
                  refs={refs}
                  replacing={preview}
                  setPath={browse}
                  onPick={(file, key) => {
                    try {
                      const result = replaceReference(prompt, refs, refs.indexOf(preview), key)
                      remove(undefined)
                      setPrompt(result.prompt)
                      setRefs(result.references)
                      setImages((old) => new Map(old).set(key, file))
                      showPreview(key)
                      report('')
                      browse(undefined)
                    } catch (e) {
                      report(tr(errorText(e)))
                    }
                  }}
                />
              </>
            ) : (
              <PickRefs
                activePath={previewPath}
                preview={togglePreview}
                mode={mode}
                model={settings.model}
                root={root.path}
                refs={refs}
                images={images}
                setImages={setImages}
                picking={visible && picking}
                setPicking={setPicking}
                adding={adding}
                setAdding={showAdding}
                change={(next) => {
                  const deleted = refs.findIndex((r) => !next.some((v) => v.path === r.path))
                  if (deleted >= 0 && promptReferences(prompt, refs).some((m) => m.index === deleted)) {
                    remove(refs[deleted].path)
                    return
                  }
                  remove(undefined)
                  if (!next.some((r) => r.path === previewPath)) showPreview(undefined)
                  setRefs(next)
                }}
              />
            )}
            {removeIndex >= 0 && (
              <div className="seed-removal" role="status">
                <span>
                  {referenceName(refs, removeIndex)} 在提示词中引用了 {hits.length} 次
                </span>
                <button type="button" onClick={() => remove(undefined)}>
                  {tr('取消')}</button>
                <button
                  type="button"
                  onClick={() => {
                    let text = prompt
                    for (const hit of [...hits].reverse())
                      text = text.slice(0, hit.start) + text.slice(hit.end)
                    setPrompt(text)
                    setRefs(refs.filter((r) => r.path !== removing))
                    if (previewPath === removing) showPreview(undefined)
                    remove(undefined)
                  }}
                >
                  {tr('一起移除')}</button>
              </div>
            )}
            {visible && !picking && preview && !replaceDir && (
              <ReferenceGallery
                items={refs}
                index={refs.indexOf(preview)}
                select={(i) => showPreview(refs[i].path)}
                close={() => showPreview(undefined)}
                actions={
                  <button
                    type="button"
                    onClick={() =>
                      browse(dirOf(assetRoot(root.path).replace(/[/\\]$/, '') + '/' + preview.path))
                    }
                  >
                    {tr('替换')}</button>
                }
                insert={() => {
                  if (editor.current?.insert(preview)) showPreview(undefined)
                }}
              >
                <ReferencePreview
                  key={preview.path}
                  item={preview}
                  known={images.get(referenceKey(preview))}
                />
                {mode !== 'frames' && <input className="gen-purpose" value={preview.purpose ?? ''} maxLength={80}
                  placeholder={tr('参考用途，例如：人物造型')} aria-label={tr('参考用途')}
                  onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') e.preventDefault() }}
                  onChange={(e) => setRefs(refs.map((v) => (v === preview ? { ...v, purpose: e.target.value || undefined } : v)))} />}
              </ReferenceGallery>
            )}

            <SeedPrompt
              editor={editor}
              active={previewPath}
              preview={(path) => {
                browse(undefined)
                togglePreview(path)
              }}
              images={images}
              dir={dir}
              root={root.path}
              mode={mode}
              model={settings.model}
              refs={refs}
              value={prompt}
              change={setPrompt}
              attach={attach}
            />
            {kind === 'video' && !model?.infersTask && !!refs.length && refs.every((r) => r.kind === 'audio') && (
              <small>再拖入一张图片或一段视频，即可搭配这段音频。</small>
            )}
            {mode === 'video' && model?.infersTask && refs.some((r) => r.kind === 'video') && (ratio !== 'auto' || settings.seconds !== AUTO_DURATION) && (
              <small>{tr('要编辑或延长参考视频，请把画幅设为自适应；编辑时再把时长设为自动。')}</small>
            )}
            {existing && <p className="seed-existing"><span>{tr('同目录已有')}「{existing.name}」</span>
              <button type="button" onClick={() => void adopt()}>{tr('用作成品')}</button></p>}
            {refs.some((r) => r.expectedHash) && <small>沿用上次的参考素材。原件变更后需重新选择。</small>}
            {error && <p role="alert">{error}</p>}
            {!error && videoLimits && refs.filter((r) => r.kind === 'video').slice(0, model?.references.video).map((ref) => (
              <VideoReferenceHint key={referenceKey(ref)} item={ref} limits={videoLimits} />
            ))}
          </div>
          <footer>
            <ModelButton models={availableModels(kind, capabilities?.models)} value={settings.model} open={choosing}
              toggle={(open) => { showModels(open); if (open) showOptions(false) }}
              choose={(id) => changeSettings({ model: id })} issue={(id) => referenceIssue(mode, refs, id)} />
            <SettingsButton mode={mode} locked={!!editing} settings={settings} open={options} change={changeSettings}
              toggle={(open) => { showOptions(open); if (open) showModels(false) }} />
            {capabilities && !configured ? <>
              <small>{tr('还没有配置生成服务')}</small>
              {setup && <button type="button" className="seed-primary seed-setup" onClick={setup}>{tr('去设置')}</button>}
            </> : <>
              {capabilities && !ready ? <small>{tr('当前模型或参考暂不可用')}</small>
                : <Price kind={kind} work={{ model: settings.model, seconds: settings.seconds, size: kind === 'audio' ? refs.some((r) => r.kind === 'video') ? 'video' : 'text' : settings.size }} />}
              <button className="seed-primary seed-send" aria-label={tr('生成')} title={tr('生成') + '（⌘ / Ctrl + Enter）'}
                aria-busy={submitting} disabled={busy || !ready || !prompt.trim()}>
                {submitting ? <LoaderCircle className="spin" /> : <ArrowUp />}
              </button>
            </>}
          </footer>
        </form>
      </aside>
    </>
  )
}

function Snapshot({ record, index }: { record: Provenance; index: number }) {
  const tr = useT()
  const ref = record.seed.references[index]
  const { url, error } = useSnapshotUrl(record.id, index)
  const [compare, setCompare] = useState('')
  const root = useUi((s) => s.root)
  useEffect(() => {
    if (!root) return
    let live = true
    const path = [assetRoot(root.path), record.base, ref.path].filter(Boolean).join('/')
    const current = seedHost.history(path)
    current.then(
      (h) => {
        if (live) setCompare(h.hash === ref.expectedHash ? tr('原件一致') : tr('原件已变更'))
      },
      () => {
        if (live) setCompare(tr('原件不可用'))
      }
    )
    return () => {
      live = false
    }
  }, [root, record, ref])
  return (
    <div className="seed-snapshot">
      {error || (!url ? tr('读取快照…') : <MediaPreview item={ref} url={url} />)}
      <small>{record.manual ? '关联时' : '生成时'}的快照 · {compare || '正在比对原件…'}</small>
    </div>
  )
}
function Recipe({
  output,
  view,
  seed,
  record,
  dir,
  sourcePath,
  base = record?.base,
  used = !!record,
  actions,
}: {
  used?: boolean
  actions?: ReactNode
  output?: Entry
  view?: HistoryView
  sourcePath: string
  seed: Seed
  record?: Provenance
  dir: string
  base?: string
}) {
  const tr = useT()
  const [ref, setRef] = useState<number | undefined>(
    view === 'references' && seed.references.length ? 0 : undefined
  )
  const [copied, setCopied] = useState(false)
  const returnFocus = useRef<HTMLButtonElement>(null)
  const closeReference = () => {
    setRef(undefined)
    if (view) returnFocus.current?.focus({ preventScroll: true })
  }
  const [comparison, compare] = useState<number>()
  const mentions = promptReferences(seed.prompt, seed.references)
  const active = ref === undefined ? undefined : seed.references[ref]
  const pictures = useSnapshotPictures(record)
  const { peek, unpeek, panel: peeking } = useReferencePeek(seed.references, undefined,
    record ? { snapshots: (path) => pictures?.get(path) } : { base })
  const thumb = (r: SeedRef) => {
    const Icon = marks[r.kind]
    if (!record) return <ReferenceThumb item={r} base={base} />
    return pictures?.has(r.path) ? <img src={pictures.get(r.path)} alt={r.path} draggable={false} /> : <Icon />
  }
  const button = (i: number) => ({
    type: 'button' as const, 'aria-pressed': i === ref,
    'aria-label': tr(record ? '查看快照' : '预览') + ' ' + referenceName(seed.references, i),
    onMouseEnter: (e: React.MouseEvent) => peek(seed.references[i].path, e.currentTarget),
    onMouseLeave: unpeek,
    onClick: () => { unpeek(); setRef(i === ref ? undefined : i) },
  })
  // The same rows as the editor, so a finished prompt reads the way it was written.
  return (
    <div className="seed-recipe" onKeyDown={(event) => {
      if (event.key === 'Escape' && ref !== undefined && comparison === undefined) {
        event.stopPropagation()
        event.preventDefault()
        closeReference()
      }
    }}>
      <div className="seed-fields">
        <ShotLinkButton dir={dir} link={seed.tableSource} seedId={seed.seedId} />
        {!!seed.references.length && <div className="gen-refs" role="group" aria-label={tr('参考素材')} onScroll={unpeek}
          data-frames={seed.kind === 'video' && seed.parameters.mode === 'frames'}>
          {seed.references.map((r, i) => <div className="seed-ref" key={r.path} data-label={[tr('首帧'), tr('尾帧')][i]}>
            <button className="seed-thumb" {...button(i)}>{thumb(r)}</button>
            <span className="gen-index">{i + 1}</span>
          </div>)}
        </div>}
        {peeking}
        {active && ref !== undefined && (
          <ReferenceGallery items={seed.references} index={ref} select={setRef}
            focusOnOpen={!!view} close={closeReference}
            actions={record && (output?.fileType === 'image' || output?.fileType === 'video') && active.kind !== 'audio' && (
              <button type="button" className="compare-output" title={tr('对比成品与当前快照')}
                aria-label={'对比成品与快照 ' + referenceName(seed.references, ref)} onClick={() => compare(ref)}>
                <Columns2 />{tr('对比')}</button>
            )}>
            {record ? (
              <Snapshot key={ref} record={record} index={ref} />
            ) : (
              <ReferencePreview key={active.path} item={active} base={base} />
            )}
          </ReferenceGallery>
        )}
        <p className="seed-text">
          {mentions.map((m, i) => (
            <span key={m.start}>
              {seed.prompt.slice(mentions[i - 1]?.end ?? 0, m.start)}
              <button className="seed-token" {...button(m.index)}>
                <i>{thumb(seed.references[m.index])}</i><span>{referenceName(seed.references, m.index)}</span>
              </button>
            </span>
          ))}
          {seed.prompt.slice(mentions.at(-1)?.end ?? 0)}
        </p>
      </div>
      {comparison !== undefined && record && output && (
        <SnapshotCompare
          record={record}
          initialIndex={comparison}
          output={output}
          close={() => compare(undefined)}
        />
      )}
      <footer>
        <span className="gen-model"><Sparkle /><span>{modelLabel(seed)}</span></span>
        <span className="gen-summary"><span>{seedSpec(seed).map((part) => tr(part)).join(' · ')}</span></span>
        <Price kind={seed.kind} work={seedWork(seed)} />
        <button ref={returnFocus} type="button" className="seed-save"
          onClick={() =>
            void host
              .copyText(seed.prompt)
              .then(() => setCopied(true))
              .catch(() => toast(tr('复制失败')))
          }
        >
          {copied ? tr('已复制') : tr('复制提示词')}
        </button>
        {used && <button type="button" className={actions ? 'seed-save' : 'seed-primary'} title={tr('在旁边的新节点里再做一次')}
        onClick={() =>
          composeSeed({
            dir,
            anchor: !useUi.getState().preview ? engine?.seedBeside(sourcePath) : undefined,
            initial: base
              ? seedSchema.parse({
                  ...seed,
                  prompt: seed.prompt.replace(/@「([^」]+)」/g, (text, path) =>
                    seed.references.some((r) => r.path === path) ? '@「' + base + '/' + path + '」' : text
                  ),
                  references: seed.references.map((r) => ({ ...r, path: base + '/' + r.path })),
                })
              : seed,
          })
        }
        >
          {tr('重新生成')}
        </button>}
        {actions}
      </footer>
    </div>
  )
}

/** The strip above a saved prompt: what it is and when on the left, its file on the right. */
function RecipeHead({ kind, name, children, close, label }: { kind?: Seed['kind']; name?: string; children?: ReactNode; close?: () => void; label: string }) {
  const tr = useT()
  const Mark = kind ? marks[kind] : TextQuote
  return <header className="gen-head">
    <b className="gen-kind"><Mark />{tr(kind ? kindLabel[kind] : '提示词')}</b>
    {children}
    <span className="gen-name" title={name}><span>{name}</span></span>
    {close && <button type="button" className="seed-cancel origin-close" aria-label={label} onClick={close}><X /></button>}
  </header>
}

export function History({ entry, view, close }: { entry: Entry; view?: HistoryView; close?: () => void }) {
  const tr = useT()
  const [data, setData] = useState<SeedHistory>(),
    [error, report] = useState(''),
    [chosen, select] = useState<number>()
  useEffect(() => {
    let live = true
    const query = seedHost.history(entry.path)
    query.then(
      (d) => {
        if (live) setData(d)
      },
      (e) => {
        if (live) report(tr(errorText(e)))
      }
    )
    return () => {
      live = false
    }
  }, [entry.path])
  const index = chosen ?? (data ? sourceRecordIndex(data.records, entry.seedSlot?.seedId) : 0)
  const record = data?.records[index]
  const recordLabel = (r: Provenance) => tr(r.manual ? '关联' : '生成') + ' · ' + compactTime.format(r.at)
  return (
    <>
      <RecipeHead kind={record?.seed.kind} name={record?.outputName ?? entry.name} close={close} label={tr('关闭面板')}>
        {data && data.records.length > 1 ? (
          <Select className="origin-records" label={tr('来源记录')} value={index}
            title={record && record.outputName + ' · ' + recordTime.format(record.at)} onChange={select}
            options={data.records.map((r,i)=>({value:i,label:recordLabel(r)}))}/>
        ) : record && <small title={recordTime.format(record.at)}>{recordLabel(record)}</small>}
      </RecipeHead>
      {error ? <p className="seed-note" role="alert">{error}</p> : !data ? <p className="seed-note">{tr('正在计算内容指纹…')}</p> : (
        <>
          {record ? (
            <Recipe
              output={entry}
              view={view}
              sourcePath={entry.path}
              key={record.id}
              record={record}
              seed={record.seed}
              dir={dirOf(entry.path)}
            />
          ) : (
            <p className="seed-note">{tr('当前工作区没有这份内容的生成记录。')}</p>
          )}
          <details className="seed-hashes">
            <summary>{tr('更多')}</summary>
            <small>{tr('文件指纹')} · {data.hash}</small>
            {record?.seed.references.map(
              (r, i) =>
                r.expectedHash && (
                  <small key={r.path}>
                    {tr('参考')}{i + 1} · {r.expectedHash}
                  </small>
                )
            )}
          </details>
        </>
      )}
    </>
  )
}

export function OriginButton({ entry }: { entry: Entry }) {
  const tr = useT()
  const [open, show] = useState(false)
  return (
    <>
      <button className="origin-action" aria-label={tr('提示词')} title={tr('查看提示词和参考')} onClick={() => show(true)}>
        <TextQuote />
        <span>{tr('提示词')}</span>
      </button>
      {open && (
        <Sheet title={tr('提示词')} close={() => show(false)}>
          <History key={entryRevision(entry)} entry={entry} />
        </Sheet>
      )}
    </>
  )
}

function SeedSummary({ entry, open }: { entry: Entry; open: () => void }) {
  const tr = useT()
  const card = entry.seed!
  const [resuming, setResuming] = useState(false)
  const resume = async () => {
    if (!card.resume || !card.jobId || resuming) return
    setResuming(true)
    try {
      await seedHost.resume(card.jobId)
      await engine?.refresh([dirOf(entry.path)])
    } catch (e) {
      toast(tr(errorText(e)), { kind: 'bad' })
    } finally {
      setResuming(false)
    }
  }
  // An unfinished or failed node opens straight into its prompt. A finished one keeps the record of it.
  const editable = unwritten(card) || retryable(card)
  const edit = () => void openNode(entry).then((opened) => { if (!opened) open() })
  const again = async () => {
    if (resuming) return
    setResuming(true)
    try {
      await retryNode(entry)
    } catch (e) {
      toast(tr(errorText(e)), { kind: 'bad' })
    } finally {
      setResuming(false)
    }
  }
  const Mark = card.kind ? marks[card.kind] : CircleAlert
  const active = ['running', 'submitted', 'preparing'].includes(card.state)
  const fault = ['invalid', 'interrupted', 'failed'].includes(card.state)
  const params = [
    card.kind && tr(kindLabel[card.kind]),
    card.aspectRatio,
    card.spec,
    card.referenceCount ? card.referenceCount + ' ' + tr('份参考') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <button className="seed-summary-body" onClick={editable ? edit : open} title={editable ? tr('编辑提示词') : undefined}>
        <span className="seed-summary-prompt">{card.promptPreview || card.phase}</span>
      </button>
      <button className="seed-summary-meta" onClick={open}>
        <Mark />
        <span className={fault ? 'seed-summary-issue' : undefined} title={params}>
          {active || fault ? tr(card.phase) : params || tr('无法读取提示词')}
        </span>
        <b>
          {tr(active ? '进度' : fault ? '详情' : '提示词')}
          <ChevronRight />
        </b>
      </button>
      {card.resume && card.jobId && (
        <button disabled={resuming} className="seed-summary-resume" onClick={() => void resume()}>
          <RefreshCw />{resuming ? tr('正在恢复') : tr('恢复查询原任务')}
        </button>
      )}
      {retryable(card) && (
        <button disabled={resuming} className="seed-summary-resume" onClick={() => void again()}>
          <RefreshCw />{tr(resuming ? '正在重试' : '重试')}
        </button>
      )}
      <ShotLinkButton dir={dirOf(entry.path)} link={card.tableSource} seedId={card.seedId} />
    </>
  )
}

/** Keeps a panel beside the selected card while the canvas moves. */
function useNodePlace(panel: React.RefObject<HTMLElement | null>, mode: Parameters<typeof nodeToolsPosition>[5] | undefined, path: string) {
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !engine || !mode) return
    // Measure only when the contents change. Pan and zoom share the canvas
    // renderer’s frame, including title bounds and the drag visibility state.
    const measure = () => ({ w: el.offsetWidth, h: el.offsetHeight })
    let size = measure()
    // Opening a prompt moves the canvas only as far as the panel needs to fit under the card.
    const card = mode === 'detail' ? engine.seedNode(path) : undefined
    const observer = new ResizeObserver(() => {
      const grew = measure().h > size.h
      size = measure()
      if (grew) card?.reveal(card.preview(), size.h + 18)
    })
    card?.reveal(card.preview(), size.h + 18)
    observer.observe(el)
    const unsubscribe = engine.subscribeSelectionFrame((rect, width, height, titles) => {
      if (!rect) {
        el.style.visibility = 'hidden'
        return
      }
      const { x, y } = nodeToolsPosition(rect, width, height, size.w, size.h, mode, titles, engine?.coversNeighbor)
      const transform = 'translate3d(' + x + 'px,' + y + 'px,0)'
      if (el.style.transform !== transform) el.style.transform = transform
      if (el.style.visibility !== 'visible') el.style.visibility = 'visible'
    })
    return () => { observer.disconnect(); unsubscribe() }
  }, [mode, path])
}

/** A card is selected as the button goes down, before anything here could hear of it. */
let held = false
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { held = true }, true)
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => { held = false }, true)
}
/** Selecting what was generated opens its prompt, once the canvas is still and no button is held, so that a drag or
 * a double click goes first. A card that fills the view is being looked at, and is left alone. */
function useOpenOnSelect(wanted: boolean, path: string, open: () => void) {
  const latest = useRef(open)
  latest.current = open
  useEffect(() => {
    const active = engine
    if (!wanted || !active) return
    let timer: ReturnType<typeof setTimeout> | undefined, last = '', high = false
    const settle = () => { clearTimeout(timer); timer = setTimeout(() => { if (!held) { stop(); if (!high) latest.current() } }, 260) }
    const release = () => { held = false; settle() }
    const unsubscribe = active.subscribeSelectionFrame((rect, _width, height) => {
      const now = rect ? [rect.x, rect.y, rect.w, rect.h].map(Math.round).join() : ''
      if (now === last) return
      last = now
      if (!rect) return clearTimeout(timer)
      high = rect.h > height * .5
      settle()
    })
    const stop = () => { clearTimeout(timer); unsubscribe(); window.removeEventListener('pointerup', release, true); window.removeEventListener('pointercancel', release, true) }
    window.addEventListener('pointerup', release, true); window.addEventListener('pointercancel', release, true)
    return stop
  }, [wanted, path])
}

export function CanvasNodeTools({
  entry,
  close,
  compact,
  openRecipe,
}: {
  compact?: boolean
  entry: Entry
  close: () => void
  openRecipe: () => void
}) {
  const tr = useT(), small = useMobile()
  const panel = useRef<HTMLElement>(null), bar = useRef<HTMLElement>(null)
  const [history, showHistory] = useState<HistoryView>()
  // Opened by hand it takes the keyboard. Opened by selecting, the keys still belong to the canvas.
  const asked = useRef(false)
  const result = !compact && !entry.seed
  // There is no room for both on a phone.
  const actions = result && !(small && history)
  const detail = !compact && (!!entry.seed || !!history)
  useNodePlace(bar, actions ? history ? 'above' : 'actions' : undefined, entry.path)
  useNodePlace(panel, compact ? 'summary' : detail ? 'detail' : undefined, entry.path)
  useOpenOnSelect(result && !small && (!!entry.seedSlot || !!entry.generationRefs?.length), entry.path, () => showHistory((old) => old ?? 'prompt'))
  const returnTo = useRef<HistoryView | undefined>(undefined)
  const choose = (view?: HistoryView) => { asked.current = true; showHistory((old) => old === view ? undefined : view) }
  useLayoutEffect(() => {
    if (history) {
      if (!asked.current) return
      returnTo.current = history
      panel.current?.querySelector<HTMLButtonElement>('.origin-close')?.focus({ preventScroll: true })
    } else if (returnTo.current) {
      bar.current?.querySelector<HTMLButtonElement>('[data-view="' + returnTo.current + '"]')?.focus({ preventScroll: true })
      returnTo.current = undefined
    }
  }, [history])
  return <>
    {actions && <aside ref={bar} className="seed-media-actions" aria-label={tr('素材操作')}>{isPage(entry) ? <PageActions entry={entry} /> : <MediaActions entry={entry} view={history} onHistory={choose} />}</aside>}
    {(compact || detail) && <aside
      ref={panel}
      className={compact ? 'seed-summary' : 'seed-node-panel'}
      aria-label={compact ? tr('节点') : tr('提示词')}
      onKeyDown={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return
        if (detail && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c')
          event.stopPropagation()
        if (event.key === 'Escape' && detail && !event.defaultPrevented) {
          event.stopPropagation()
          event.preventDefault()
          if (history) showHistory(undefined)
          else close()
        }
      }}
    >
      {compact ? (
        <SeedSummary entry={entry} open={openRecipe} />
      ) : history ? (
        <div className="seed-inner">
          <History key={entryRevision(entry) + history} entry={entry} view={asked.current ? history : undefined} close={() => showHistory(undefined)} />
        </div>
      ) : (
        <SeedDetail entry={entry} close={close} />
      )}
    </aside>}
  </>
}

export function SeedDetail({ entry, close }: { entry: Entry; close?: () => void }) {
  const tr = useT()
  const [seed, setSeed] = useState<Seed>(),
    [error, report] = useState(''),
    [busy, setBusy] = useState(false)
  const [linked, setLinked] = useState<Entry>()
  const dir = dirOf(entry.path)
  // A tab may refer to an unloaded canvas directory. Read its current seed state
  // independently so an old tab cannot offer another submission.
  const siblings = useEntries(close ? undefined : dir)
  useEffect(() => {
    const state = useUi.getState()
    if (state.toast?.kind === 'ok' && state.toast.goto === entry.path) state.set({ toast: null })
  }, [entry.path])
  const current = siblings?.find((file) => file.path === entry.path)
  const card = close ? entry.seed : current?.seed
  const [revision, check] = useState(0)
  useEffect(
    () =>
      source.onDirectoryChange((event) => {
        if (event.paths.includes(dir)) check((n) => n + 1)
      }),
    [dir]
  )
  useEffect(() => {
    let live = true
    async function read() {
      const s = await readSeed(current ?? entry)
      if (!live) return
      setSeed(s)
      report('')
      const target = (await host.resolve(dir + '/' + (card?.result ?? s.outputName))).entry
      if (live) setLinked(target?.kind === 'file' ? target : undefined)
    }
    void read().catch((e) => {
      if (live) {
        setSeed(undefined)
        report(tr(errorText(e)))
      }
    })
    return () => {
      live = false
    }
  }, [entry.path, entry.size, entry.mtime, current?.mtime, current?.size, card?.result, revision])
  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    report('')
    try {
      await task()
      await refresh()
    } catch (e) {
      report(tr(errorText(e)))
    } finally {
      setBusy(false)
    }
  }
  const progress = card && ['running', 'submitted', 'preparing'].includes(card.state)
  return (
    <section className="seed-page">
      <div className="seed-inner">
        <RecipeHead kind={seed?.kind} name={seed ? seed.outputName : entry.name} close={close ?? (() => useUi.getState().set({ preview: null }))}
          label={tr(close ? '收起' : '返回目录')}>
          <small>{card && tr(card.phase)}</small>
        </RecipeHead>
        {seed && (
          <>
            <Recipe
              sourcePath={entry.path}
              seed={seed}
              dir={dir}
              base={card?.referenceBase}
              used={card?.state !== 'draft' || seed.model === 'unconfigured'}
              actions={(unwritten(card) || retryable(card)) && <>
                {unwritten(card) && seed.model !== 'unconfigured' && <button type="button" className="seed-primary" disabled={busy}
                  onClick={() => composeSeed({ dir, initial: seed, editPath: entry.path })}>{tr('编辑提示词')}</button>}
                {retryable(card) && <button type="button" className="seed-primary" disabled={busy} aria-busy={busy}
                  onClick={() => run(() => retryNode(current ?? entry))}>{tr('重试')}</button>}
              </>}
            />
            <div className="seed-status">
              {!card ? <small>{tr(siblings ? '无法确认生成状态' : '正在读取生成状态…')}</small> : progress ? (
                <small>
                  {tr(!desktop ? '服务端正在生成，可以关闭网页，稍后回来查看。'
                    : card.kind === 'video' && card.state !== 'preparing' ? '可以离开画布。重启客户端后会继续查询原任务。'
                    : '正在生成，请保持客户端运行。')}
                </small>
              ) : card.resume ? (
                <button disabled={busy} onClick={() => run(() => seedHost.resume(card.jobId!))}>{tr('恢复查询原任务')}</button>
              ) : card.state === 'interrupted' ? (
                <small>{tr('暂时无法确认任务状态，请先核对原任务。')}</small>
              ) : linked && card.result ? (
                <button className="seed-primary" onClick={() => useUi.getState().open([linked], 0)}>{tr('查看成品')}</button>
              ) : null}
              <details className="seed-more">
                <summary>{tr('更多')}</summary>
                {card?.state === 'draft' && (linked ? (
                  <button disabled={busy} onClick={() => run(() => seedHost.attach(entry.path, seed))}>
                    {tr('用同目录的文件作为成品')} · {linked.name}
                  </button>
                ) : <small>{tr('已经有成品？把它放在同一目录并命名为')} {seed.outputName}</small>)}
                <button type="button" onClick={() => void host.open(entry.path)}>{tr(native ? '打开记录文件' : '下载记录文件')}</button>
              </details>
            </div>
          </>
        )}
        {error && <p className="seed-note" role="alert">{error}</p>}
        {!seed && !error && <p className="seed-note">{tr('正在读取提示词…')}</p>}
      </div>
    </section>
  )
}
