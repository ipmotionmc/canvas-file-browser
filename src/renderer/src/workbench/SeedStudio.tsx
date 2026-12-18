import { Select, inOpenSelect } from '../ui/Select'
import { MediaThumbnail } from './MediaThumbnail'
import { useT } from '../preferences/i18n'
import { nodeToolsPosition } from '../canvas/selectionLayout'
import { MediaActions, type HistoryView } from './MediaActions'
import { useReferenceDrag } from './useReferenceDrag'
import { ShotLinkButton } from '../table/ShotResults'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  RefreshCw,
  GripHorizontal,
  Minus,
  Pencil,
  AudioLines,
  Check,
  Columns2,
  ChevronDown,
  Settings2,
  ChevronRight,
  Copy,
  Film,
  Folder,
  ImageIcon,
  Paperclip,
  Plus,
  Sprout,
  X,
} from 'lucide-react'
import { entryRevision, type Entry } from '@core/types'
import {
  seedSchema,
  kindLabel,
  nextSeedName,
  seedFormat,
  ratios,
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
import { desktop, host, assetRoot, seedHost } from '../sources/runtime'
import { engine, source } from '../App'
import type { PromptHandle } from './PromptEditor'
import { canReference, pathFrom, inputMentions } from '@core/seedSelection'
import { SnapshotCompare } from './MediaCompare'
import { useSnapshotUrl } from './useSnapshotUrl'
import { SeedPrompt } from './SeedPrompt'
import {
  referenceKey,
  MediaPreview,
  ReferenceGallery,
  ReferencePreview,
  ReferenceThumb,
  VideoReferenceHint,
} from './ReferencePreview'
import { useAgent } from '../agent/store'
import { composeSeed, dirOf, toast } from '../ui/ops'
import { useUi, type SeedDraft } from '../ui/store'
import { FileIcon, useEntries } from './Directory'
import './seeds.css'

const kinds = ['image', 'video', 'audio'] as const
const marks = { image: ImageIcon, video: Film, audio: AudioLines }
const models = { image: 'Nano Banana 2', video: 'Seedance 2.0', audio: '外部音频' }
const recordTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const compactTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method .*?: (?:Error: )?/, '')
    : '操作失败，请重试'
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
        <Sprout />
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
  replacing,
  setPath,
  onPick,
}: {
  root: string
  path: string
  kind: Seed['kind']
  refs: SeedRef[]
  replacing?: SeedRef
  setPath: (path: string) => void
  onPick: (entry: Entry, key: string, selected: boolean) => void
}) {
  const tr = useT()
  const items = useEntries(path)
  const limit = kind === 'image' ? 4 : 15
  const files = items?.filter(
    (e) => e.kind === 'dir' || (canReference(kind, e) && (!replacing || replacing.kind === e.fileType))
  )
  return (
    <div className="seed-picker">
      <button type="button" disabled={path === root} onClick={() => setPath(dirOf(path))}>
        <ArrowUp />
        {pathFrom(root, path) || '工作区根目录'}
      </button>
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
  kind,
  refs,
  images,
  setImages,
  picking,
  setPicking,
  change,
}: {
  activePath?: string
  preview: (path: string) => void
  root: string
  kind: Seed['kind']
  refs: SeedRef[]
  images: Map<string, Entry>
  setImages: React.Dispatch<React.SetStateAction<Map<string, Entry>>>
  picking: boolean
  setPicking: (value: boolean) => void
  change: (refs: SeedRef[]) => void
}) {
  const tr = useT()
  const [path, setPath] = useState<string>()
  const dragged = useRef<number | null>(null)
  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= refs.length) return
    const next = [...refs]
    next.splice(to, 0, next.splice(from, 1)[0])
    change(next)
  }
  const limit = kind === 'image' ? 4 : 15
  const canvas = useUi((s) => s.mode === 'canvas' && !s.preview)
  useEffect(() => {
    const active = engine
    if (!picking || !canvas || !active) return
    active.pickReference = (file) => {
      const key = pathFrom(assetRoot(root), file.path)
      if (!canReference(kind, file)) {
        toast(kind === 'image' ? '请选择 PNG、JPEG 或 WebP 图片' : '请选择支持的图片、视频或音频')
        return
      }
      if (!refs.some((r) => r.path === key) && refs.length < limit) {
        if (file.fileType === 'image') setImages((old) => new Map(old).set(key, file))
        change([...refs, { path: key, kind: file.fileType as Seed['kind'] }])
      }
      setPicking(false)
    }
    return () => {
      active.pickReference = undefined
    }
  }, [canvas, picking, refs, change, setPicking, kind, root, limit])
  return (
    <>
      <div className="seed-row seed-picker-row">
        {canvas && (
          <button
            type="button"
            disabled={refs.length >= limit}
            aria-pressed={picking}
            onClick={() => {
              setPath(undefined)
              setPicking(!picking)
            }}
          >
            {picking ? <X /> : <Plus />}
            {picking ? tr('取消点选') : tr('从画布选')}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setPicking(false)
            setPath(path ? undefined : root)
          }}
        >
          <Paperclip />
          {path ? tr('收起') : tr('从目录选')}
        </button>
      </div>
      {path && (
        <ReferenceDirectory
          root={root}
          path={path}
          kind={kind}
          refs={refs}
          setPath={setPath}
          onPick={(e, key, selected) => {
            if (e.fileType === 'image' && !selected) setImages((old) => new Map(old).set(key, e))
            change(
              selected
                ? refs.filter((r) => r.path !== key)
                : [...refs, { path: key, kind: e.fileType as Seed['kind'] }]
            )
          }}
        />
      )}
      {!!refs.length && (
        <div className="seed-reference-strip">
          {refs.map((r, i) => {
            return (
              <div
                key={r.path}
                className="seed-ref"
                title={r.path + ' ' + tr('· 拖动排序')}
                draggable
                tabIndex={0}
                onDragStart={(e) => {
                  dragged.current = i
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
                      .closest('.seed-reference-strip')
                      ?.querySelectorAll<HTMLButtonElement>('.seed-thumb')
                      [next]?.focus()
                    if (refs.length > 1) preview(refs[next].path)
                  }}
                  aria-label={tr('预览') + ' ' + r.path}
                  onClick={() => preview(r.path)}
                >
                  <ReferenceThumb
                    item={r}
                    known={images.get(referenceKey(r))}
                    onResolve={(entry) => setImages((old) => new Map(old).set(referenceKey(r), entry))}
                  />
                  <span>{referenceName(refs, i)}</span>
                </button>
                <button
                  type="button"
                  aria-label={tr('移除') + ' ' + r.path}
                  onClick={() => change(refs.filter((v) => v !== r))}
                >
                  <X />
                </button>
              </div>
            )
          })}
          {canvas && refs.length < 3 && <small className="seed-drop-hint">{tr('拖入画布素材，插入 @ 引用')}</small>}
        </div>
      )}
    </>
  )
}
function useCapabilities() {
  const [caps, setCaps] = useState<import('@core/referenceVideo').MediaCapabilities>()
  useEffect(() => {
    const refresh = () => { void seedHost.capabilities().then(setCaps).catch(() => {}) }
    refresh()
    return window.desktop?.mediaSettings?.listen(refresh)
  }, [])
  return caps
}
function canSubmit(caps: ReturnType<typeof useCapabilities>, kind: Seed['kind'], refs: SeedRef[]) {
  return kind !== 'audio' && caps?.[kind] && (kind !== 'video' || !refs.length || caps.references)
}
function useComposerPosition(
  panel: React.RefObject<HTMLElement | null>,
  active: boolean,
  anchor: SeedDraft['anchor'],
  placeholder: React.RefObject<HTMLDivElement | null>,
  kind: Seed['kind'],
  ratio: string
) {
  const pinned = useRef<{ x: number; y: number } | undefined>(undefined)
  const grip = useRef<{ x: number; y: number } | undefined>(undefined)
  useEffect(() => {
    if (!active) return
    const el = panel.current!,
      surface = el.parentElement!
    const slot = anchor?.preview(kind, ratio)
    const ghost = placeholder.current
    if (anchor && slot && !pinned.current) anchor.reveal(slot, el.offsetHeight)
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
    if (!el.contains(document.activeElement))
      el.querySelector<HTMLElement>('.seed-editor .cm-content')?.focus({ preventScroll: true })
    return () => {
      unsubscribe?.()
      observer.disconnect()
    }
  }, [active, anchor, panel, placeholder, kind, ratio])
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

export function SeedComposer({ draft, visible }: { draft: SeedDraft; visible: boolean }) {
  const tr = useT()
  const { dir, initial, inputs = [], anchor } = draft
  const [collapsed, collapse] = useState(false)
  const [editPath, setEditPath] = useState(draft.editPath)
  const editing = editPath && initial
  const siblings = useEntries(initial && !editing && !draft.tablePath ? dir : undefined)
  const [customName, setName] = useState<string | undefined>(
    draft.tablePath ? initial?.outputName.replace(/\.[^.]+$/, '') : undefined
  )
  const name = useMemo(
    () =>
      customName ??
      (editing
        ? editing.outputName.replace(/\.[^.]+$/, '')
        : initial
          ? nextSeedName(initial.outputName, siblings ?? [])
          : ''),
    [customName, editing, initial, siblings]
  )
  const [picking, setPicking] = useState(false)
  const [options, showOptions] = useState(false)
  const [choosing, showModels] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const close = () => useUi.getState().set({ seedDraft: null })
  const root = useUi((s) => s.root)!
  const [kind, setKind] = useState<Seed['kind']>(initial?.kind ?? draft.kind ?? 'image')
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
      new Map<string, Entry>(inputs.filter((i) => i.ref.kind === 'image').map((i) => [i.ref.path, i.entry]))
  )
  const capabilities = useCapabilities()
  const ready = canSubmit(capabilities, kind, refs)
  const videoLimits = capabilities?.referenceVideo
  const [ratio, setRatio] = useState<string>(
    initial && initial.kind !== 'audio' ? initial.parameters.aspectRatio : '16:9'
  )
  const [size, setSize] = useState<string>(initial?.kind === 'image' ? initial.parameters.imageSize : '2K')
  const [seconds, setSeconds] = useState(
    initial && initial.kind !== 'image' ? initial.parameters.durationSeconds : 8
  )
  const [audio, setAudio] = useState(initial?.kind === 'video' ? initial.parameters.generateAudio : true)
  const [error, report] = useState(''),
    [busy, setBusy] = useState(false)
  const canvas = useUi((s) => s.mode === 'canvas' && !s.preview)
  const freeLayout = useUi((s) => s.layoutEdit.active)
  const placeholder = useRef<HTMLDivElement>(null)
  const expanded = visible && !collapsed && !picking
  const placement = canvas && freeLayout && !editing ? anchor : undefined
  const move = useComposerPosition(panel, expanded, placement, placeholder, kind, ratio)
  const attach = (ref: SeedRef, file: Entry) => {
    setRefs((old) => [...old, ref])
    if (ref.kind === 'image') setImages((old) => new Map(old).set(ref.path, file))
  }
  useReferenceDrag(canvas && expanded && !busy && !replaceDir && !removing ? engine : null, panel, (file) => {
    if (!canReference(kind, file))
      return toast(kind === 'image' ? '生图只支持 PNG、JPEG 或 WebP 图片' : tr('不支持这种参考格式'))
    const path = pathFrom(assetRoot(root.path), file.path)
    const existing = refs.find((r) => r.path === path)
    const limit = kind === 'image' ? 4 : 15
    if (!existing && refs.length >= limit) return toast('最多可添加 ' + limit + ' 份参考素材')
    if (path.includes('」')) return toast('此文件名不能插入提示词，请用「从画布选」添加参考')
    const ref = existing ?? { path, kind: file.fileType as Seed['kind'] }
    if (!existing && kind === 'video') {
      const max = ref.kind === 'image' ? 9 : 3
      if (refs.filter((r) => r.kind === ref.kind).length >= max)
        return toast('视频最多可引用 ' + max + ' 份' + kindLabel[ref.kind] + tr('素材'))
    }
    if (!editor.current?.insert(ref)) return
    if (!existing) attach(ref, file)
    showPreview(undefined)
    showModels(false)
    showOptions(false)
    report('')
  })
  useEffect(() => {
    const active = engine
    if (!canvas || !active || !expanded || !refs.length) return
    const prefix = assetRoot(root.path).replaceAll('\\', '/').replace(/\/$/, '') + '/'
    const labels = new Map<string, string>()
    refs.forEach((r, i) => {
      if (!r.expectedHash) labels.set(prefix + r.path, '@' + referenceName(refs, i))
    })
    active.draftReferences = labels
    return () => {
      active.draftReferences = undefined
    }
  }, [expanded, canvas, root.path, refs])
  useEffect(() => {
    if (!visible || collapsed || picking) return
    const target = error
      ? '[role=alert]'
      : removing
        ? '.seed-removal'
        : replaceDir
          ? '.seed-picker'
          : choosing
            ? '.seed-models'
            : options
              ? '.seed-options'
              : preview
                ? '.seed-live-preview'
                : undefined
    if (target) panel.current?.querySelector(target)?.scrollIntoView({ block: options ? 'start' : 'nearest' })
  }, [visible, collapsed, picking, error, removing, replaceDir, choosing, options, preview])
  useEffect(() => {
    if (!visible || collapsed) return
    const escape = (e: KeyboardEvent) => {
      if (inOpenSelect(e) || e.key !== 'Escape' || e.isComposing || document.querySelector('dialog[open],.cloud-menu-layer,.canvas-menu-layer'))
        return
      if (
        !picking &&
        !panel.current?.contains(e.target as Node) &&
        e.target !== document.getElementById('stage')
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (panel.current?.querySelector('.seed-mentions')) {
        editor.current?.dismiss()
      } else if (picking) setPicking(false)
      else if (removing) remove(undefined)
      else if (replaceDir) browse(undefined)
      else if (preview) showPreview(undefined)
      else if (choosing) showModels(false)
      else if (options) showOptions(false)
      else if (!busy) collapse(true)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [picking, busy, visible, choosing, options, preview, collapsed, replaceDir, removing])
  const extension =
    initial?.kind === kind
      ? initial.outputName.slice(initial.outputName.lastIndexOf('.'))
      : kind === 'image'
        ? '.png'
        : kind === 'video'
          ? '.mp4'
          : '.wav'
  const Mark = marks[kind]
  const suggested = prompt
    .replace(/@「[^」]*」/g, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .trim()
    .split(/[，。！？,!?]/)[0]
    .slice(0, 20)
    .trim()
  const base = (name.trim() || suggested).replace(/\.(seed\.json|png|jpe?g|webp|mp4|mp3|wav|m4a)$/i, '')
  const saving = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const save = async (submit: boolean) => {
    if (saving.current || busy || (initial && !editing && !siblings && !customName)) return
    if (removeIndex >= 0) return toast('请先确认是否移除参考素材')
    if (Array.from(prompt.matchAll(/@「([^」]+)」/g)).some((m) => !refs.some((r) => r.path === m[1])))
      return report('提示词引用了已移除的素材，请重新添加或删除引用。')
    if (!editing && !base && refs.length && !customName) {
      panel.current?.querySelector<HTMLElement>('.seed-editor .cm-content')?.focus()
      return report('请在引用后补充创作描述，或在生成参数中填写文件名。')
    }
    if (!editing && (!base || /[\\/:]/.test(base) || base.startsWith('.') || base.length > 180))
      return report('请填写有效的文件名，不含路径。')
    if (!prompt.trim()) return report(tr('请填写提示词'))
    if (kind === 'video' && refs.length && !refs.some((r) => r.kind !== 'audio'))
      return report('参考视频至少需要一张图片或一段视频。')
    const data = seedSchema.safeParse({
      format: seedFormat,
      version: 1,
      seedId: editing ? editing.seedId : crypto.randomUUID(),
      tableSource: initial?.tableSource,
      kind,
      model: kind === 'image' ? 'nano-banana-2' : kind === 'video' ? 'seedance-2.0' : 'unconfigured',
      outputName: editing ? editing.outputName : base + extension,
      prompt: prompt.trim(),
      references: refs,
      parameters:
        kind === 'image'
          ? { imageSize: size, aspectRatio: ratio }
          : kind === 'video'
            ? {
                mode: refs.length ? 'reference' : 'text',
                aspectRatio: ratio,
                durationSeconds: seconds,
                resolution: '720p',
                generateAudio: audio,
              }
            : { durationSeconds: seconds },
    })
    if (!data.success) return report('请检查参考类型、数量、用途和生成参数。')
    saving.current = true
    setSubmitting(submit)
    setBusy(true)
    report('')
    const sessionId = useAgent.getState().activeId
    try {
      const path =
        editPath && initial
          ? await seedHost.update(editPath, initial, data.data)
          : await seedHost.save(dir, data.data)
      let message = editing ? tr('修改已保存') : '草稿已保存，打开配方可继续创作'
      let failed = false
      if (submit && ready) {
        try {
          if (await seedHost.submit(path, data.data, sessionId)) message = '已提交，可在画布中查看进度'
        } catch (e) {
          message = '种子已保存。' + errorText(e)
          failed = true
        }
      }
      if (useUi.getState().seedDraft !== draft) return
      close()
      const state = useUi.getState()
      state.set({ ...(draft.tablePath ? {} : { preview: null }), refresh: state.refresh + 1 })
      if (!editing && !draft.tablePath && state.mode === 'canvas')
        await engine?.afterCreate(dir, path, anchor)
      else await engine?.refresh([dir])
      toast(message, { kind: failed ? 'bad' : 'ok', goto: path })
    } catch (e) {
      report(errorText(e))
    } finally {
      saving.current = false
      setSubmitting(false)
      setBusy(false)
    }
  }
  return (
    <>
      {expanded && placement && (
        <div ref={placeholder} className="seed-placement" data-kind={kind} aria-hidden="true" hidden>
          <span>
            <Mark />
            {kindLabel[kind]}
            {kind !== 'audio' && ' · ' + ratio}
          </span>
        </div>
      )}
      <aside
        ref={panel}
        hidden={!visible}
        className={'seed-composer seed-inner' + (collapsed ? ' collapsed' : '')}
        aria-label={editing ? tr('编辑草稿') : tr('新建种子')}
        onKeyDown={modalKey}
      >
        {collapsed && (
          <button className="seed-resume" aria-label={tr('继续编辑草稿')} onClick={() => collapse(false)}>
            <Sprout />
            <span>{base || '未命名草稿'}</span>{tr('继续编辑')}</button>
        )}
        <form
          className="seed-form"
          inert={busy}
          onKeyDownCapture={(e) => {
            if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              void save(false)
            }
          }}
          onSubmit={(e) => {
            e.preventDefault()
            void save(false)
          }}
        >
          <div className="seed-grip" title={tr('拖动编辑器，不改变种子位置')} {...move}>
            <GripHorizontal />
          </div>
          <button
            type="button"
            className="seed-fold"
            aria-label={tr('收起草稿')}
            title={tr('收起并保留输入（Esc）')}
            onClick={() => collapse(true)}
          >
            <Minus />
          </button>
          <button
            type="button"
            className="seed-cancel"
            disabled={busy}
            title={tr('放弃本次编辑')}
            aria-label={editing ? tr('放弃修改') : tr('取消新建')}
            onClick={close}
          >
            <X />
          </button>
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
                  kind={kind}
                  refs={refs}
                  replacing={preview}
                  setPath={browse}
                  onPick={(file, key) => {
                    try {
                      const result = replaceReference(prompt, refs, refs.indexOf(preview), key)
                      remove(undefined)
                      setPrompt(result.prompt)
                      setRefs(result.references)
                      if (file.fileType === 'image') setImages((old) => new Map(old).set(key, file))
                      showPreview(key)
                      report('')
                      browse(undefined)
                    } catch (e) {
                      report(errorText(e))
                    }
                  }}
                />
              </>
            ) : (
              <PickRefs
                activePath={previewPath}
                preview={togglePreview}
                kind={kind}
                root={root.path}
                refs={refs}
                images={images}
                setImages={setImages}
                picking={visible && picking}
                setPicking={setPicking}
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
            {visible && !picking && !collapsed && preview && !replaceDir && (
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
              kind={kind}
              refs={refs}
              value={prompt}
              change={setPrompt}
              attach={attach}
            />
            {choosing && (
              <div className="seed-models">
                {kinds.map((k) => {
                  const Icon = marks[k]
                  const blocked = k === 'image' && (refs.length > 4 || refs.some((r) => r.kind !== 'image'))
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kind === k}
                      disabled={blocked}
                      title={blocked ? '生图支持最多四张图片，请先移除多余参考' : models[k]}
                      onClick={() => {
                        setKind(k)
                        showModels(false)
                        panel.current?.querySelector<HTMLElement>('.seed-editor .cm-content')?.focus()
                      }}
                    >
                      <Icon />
                      {k === 'video' ? tr('生视频') : k === 'image' ? tr('生图') : tr('音频')}
                      <span>{models[k]}</span>
                      {kind === k && <Check />}
                    </button>
                  )
                })}
              </div>
            )}
            {options && (
              <>
                <div className="seed-options">
                  {kind !== 'audio' && (
                    <div className="seed-select-field">
                      {tr('画幅')}<Select label={tr('画幅')} value={ratio} onChange={setRatio}
                        options={ratios.map(value=>({value,label:value}))}/>
                    </div>
                  )}
                  {kind === 'image' ? (
                    <div className="seed-select-field">
                      {tr('尺寸')}<Select label={tr('尺寸')} value={size} onChange={setSize}
                        options={['1K','2K','4K'].map(value=>({value,label:value}))}/>
                    </div>
                  ) : (
                    <label>
                      {tr('时长（秒）')}<input
                        type="number"
                        min={kind === 'video' ? 5 : 1}
                        max={kind === 'video' ? 15 : undefined}
                        required
                        value={seconds || ''}
                        onChange={(e) => setSeconds(Number(e.target.value))}
                      />
                    </label>
                  )}
                  {kind === 'video' && (
                    <label className="seed-check">
                      <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} />
                      {tr('生成声音')}</label>
                  )}
                </div>
                {refs.map((r, i) => (
                  <label key={r.path} className="seed-purpose">
                    <span title={r.path}>{referenceName(refs, i)}</span>
                    <input
                      value={r.purpose ?? ''}
                      placeholder={tr('参考用途')}
                      aria-label={tr('参考用途') + ' ' + (i + 1)}
                      maxLength={80}
                      onChange={(e) =>
                        setRefs(
                          refs.map((v) => (v === r ? { ...v, purpose: e.target.value || undefined } : v))
                        )
                      }
                    />
                  </label>
                ))}
                {!editing && (
                  <label className="seed-filename">
                    <Folder />
                    <span title={dir}>{dir.split(/[/\\]/).at(-1) || root.name} /</span>
                    <input
                      name="seed-file-name" aria-label={tr('文件名')}
                      placeholder={suggested || tr('默认使用提示词开头')}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <span>.seed.json</span>
                  </label>
                )}
              </>
            )}
            {kind === 'video' && !!refs.length && refs.every((r) => r.kind === 'audio') && (
              <small>再拖入一张图片或一段视频，即可搭配这段音频。</small>
            )}
            {refs.some((r) => r.expectedHash) && <small>沿用上次的参考素材。原件变更后需重新选择。</small>}
            {error && <p role="alert">{error}</p>}
            {!error && kind === 'video' && videoLimits && refs.filter((r) => r.kind === 'video').slice(0, 3).map((ref) => (
              <VideoReferenceHint key={referenceKey(ref)} item={ref} limits={videoLimits} />
            ))}
          </div>
          <footer>
            <button
              type="button"
              className="seed-model-select"
              disabled={!!editing}
              aria-label={tr('选择类型和模型')}
              aria-expanded={choosing}
              onClick={() => {
                showModels(!choosing)
                showOptions(false)
              }}
            >
              <Mark />
              {models[kind]} {!editing && <ChevronDown />}
            </button>
            <button
              type="button"
              aria-label={tr('生成参数与文件名')}
              aria-expanded={options}
              onClick={() => {
                showOptions(!options)
                showModels(false)
              }}
            >
              <Settings2 />
              {kind !== 'audio' ? ratio + ' · ' : ''}
              {kind === 'image' ? size : seconds + ' 秒'}
            </button>
            <button
              className={ready ? 'seed-save' : 'seed-primary'}
              disabled={busy}
              title={tr('保存草稿（⌘ / Ctrl + Enter）')}
            >
              {busy && !submitting ? tr('保存中…') : editing ? tr('保存修改') : ready ? tr('草稿') : tr('保存草稿')}
              {!ready && <ArrowUp />}
            </button>
            {ready && (
              <button
                type="button"
                className="seed-primary"
                aria-label={tr('保存并生成')}
                title={tr('保存种子并立即生成')}
                disabled={busy}
                onClick={() => void save(true)}
              >
                {submitting ? tr('提交中…') : tr('生成')}
                {!submitting && <ArrowUp />}
              </button>
            )}
          </footer>
          <div className="seed-destination">
            <button
              type="button"
              onClick={() => {
                showModels(false)
                showOptions(true)
                requestAnimationFrame(() =>
                  panel.current?.querySelector<HTMLInputElement>('[name=seed-file-name]')?.focus()
                )
              }}
              title={dir}
            >
              <Folder />
              {dir.split(/[/\\]/).at(-1) || root.name} /{' '}
              {editPath?.split(/[/\\]/).at(-1) || (base || '未命名') + '.seed.json'}
            </button>
            {editing ? (
              <button
                type="button"
                className="seed-fork"
                onClick={() => {
                  setEditPath(undefined)
                  setName(undefined)
                  report('')
                  showOptions(true)
                }}
              >
                {tr('另存新版本')}</button>
            ) : (
              <small>
                {ready ? tr('每份种子生成一次') : kind === 'audio' ? tr('支持手动关联') : tr('未配置生成服务')}
              </small>
            )}
          </div>
        </form>
      </aside>
    </>
  )
}

export function NewSeed({ dir }: { dir: string }) {
  const tr = useT()
  return (
    <button className="new-seed" title={tr('新建创作种子')} aria-label={tr('新建任务')} onClick={() => composeSeed({ dir })}>
      <Sprout />
      <span className="seed-create-label">{tr('新建任务')}</span>
    </button>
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
}: {
  used?: boolean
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
  const p = seed.parameters
  const mentions = promptReferences(seed.prompt, seed.references)
  const active = ref === undefined ? undefined : seed.references[ref]
  return (
    <div className="seed-recipe" onKeyDown={(event) => {
      if (event.key === 'Escape' && ref !== undefined && comparison === undefined) {
        event.stopPropagation()
        event.preventDefault()
        closeReference()
      }
    }}>
      <ShotLinkButton dir={dir} link={seed.tableSource} seedId={seed.seedId} />
      <div className={(view ? 'origin-meta ' : 'seed-banner ') + seed.kind}>
        <span>{models[seed.kind]}</span>
        <strong title={record?.outputName ?? seed.outputName}>{record?.outputName ?? seed.outputName}</strong>
        <span>
          {[
            'aspectRatio' in p ? p.aspectRatio : '',
            'imageSize' in p ? p.imageSize : p.durationSeconds + ' 秒',
            'generateAudio' in p ? (p.generateAudio ? tr('720p · 含声音') : tr('720p · 无声')) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div className="seed-row prompt-heading">
        <b>{tr('提示词')}</b>
        <button
          ref={returnFocus}
          onClick={() =>
            void host
              .copyText(seed.prompt)
              .then(() => setCopied(true))
              .catch(() => toast(tr('复制失败')))
          }
        >
          <Copy />
          {copied ? tr('已复制') : tr('复制')}
        </button>
      </div>
      <p>
        {mentions.map((m, i) => (
          <span key={m.start}>
            {seed.prompt.slice(mentions[i - 1]?.end ?? 0, m.start)}
            <button
              type="button"
              className="seed-mention"
              title={seed.references[m.index].path}
              aria-pressed={ref === m.index}
              onClick={() => setRef(ref === m.index ? undefined : m.index)}
            >
              @{referenceName(seed.references, m.index)}
            </button>
          </span>
        ))}
        {seed.prompt.slice(mentions.at(-1)?.end ?? 0)}
      </p>
      {active && ref !== undefined && (
        <ReferenceGallery items={seed.references} index={ref} select={setRef}
          focusOnOpen={!!view} close={closeReference}
          actions={view && record && output && output.fileType !== 'audio' && active.kind !== 'audio' && (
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
      {view && active ? (
        seed.references.length > 1 && (
          <div className="origin-picks" aria-label={tr('参考素材')} role="group">
            {seed.references.map((r, i) => {
              const Icon = marks[r.kind]
              return (
                <button key={r.path} type="button" aria-pressed={i === ref} title={r.path} onClick={() => setRef(i)}>
                  <Icon /><span>{referenceName(seed.references, i)}</span>
                </button>
              )
            })}
          </div>
        )
      ) : (
        <>
          {!!seed.references.length && <b>参考素材 · {seed.references.length}</b>}
          {seed.references.map((r, i) => (
            <div className="seed-ref" key={r.path} data-active={i === ref}>
              <span>
                <strong title={r.path}>{referenceName(seed.references, i)}</strong>
                {r.purpose ? ' · ' + r.purpose : ''}
              </span>
              {record &&
                output &&
                (output.fileType === 'image' || output.fileType === 'video') &&
                r.kind !== 'audio' && (
                  <button
                    type="button"
                    className="compare-output"
                    aria-label={'对比成品与快照 ' + referenceName(seed.references, i)}
                    title={'对比成品与快照 ' + r.path}
                    onClick={() => compare(i)}
                  >
                    {tr('对比成品')}</button>
                )}
              <button onClick={() => setRef(i === ref ? undefined : i)}>
                {ref === i ? tr('收起') : record ? tr('查看快照') : tr('预览')}
              </button>
            </div>
          ))}
        </>
      )}
      {comparison !== undefined && record && output && (
        <SnapshotCompare
          record={record}
          initialIndex={comparison}
          output={output}
          close={() => compare(undefined)}
        />
      )}
      <button className="reuse-recipe"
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
        <Plus />
        {used && seed.kind !== 'audio' ? tr('再生成 · 新建种子') : tr('用此配方新建种子')}
      </button>
    </div>
  )
}

export function History({ entry, view }: { entry: Entry; view?: HistoryView }) {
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
        if (live) report(errorText(e))
      }
    )
    return () => {
      live = false
    }
  }, [entry.path])
  const index = chosen ?? (data ? sourceRecordIndex(data.records, entry.seedSlot?.seedId) : 0)
  const record = data?.records[index]
  return (
    <>
      {error ||
        (!data ? (
          '正在计算内容指纹…'
        ) : (
          <>
            {data.records.length > 1 && (
              <Select className="origin-records" label={tr('来源记录')} value={index}
                title={record && record.outputName + ' · ' + recordTime.format(record.at)} onChange={select}
                options={data.records.map((r,i)=>({value:i,label:r.outputName+' · '+(view?(r.manual?'关联 · ':'生成 · '):'')+(view?compactTime:recordTime).format(r.at)}))}/>
            )}
            {record ? (
              <>
                {(!view || data.records.length === 1) && <small>
                  {record.manual ? tr('手动关联') : tr('生成记录')} · {recordTime.format(record.at)}
                </small>}
                <Recipe
                  output={entry}
                  view={view}
                  sourcePath={entry.path}
                  key={record.id}
                  record={record}
                  seed={record.seed}
                  dir={dirOf(entry.path)}
                />
              </>
            ) : (
              <p>{tr('当前工作区没有这份内容的生成记录。')}</p>
            )}
            <details className="seed-hashes">
              <summary>{tr('核对文件指纹')}</summary>
              <small>成品 · {data.hash}</small>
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
        ))}
    </>
  )
}

export function OriginButton({ entry }: { entry: Entry }) {
  const tr = useT()
  const [open, show] = useState(false)
  return (
    <>
      <button className="origin-action" aria-label={tr('生成来源')} title={tr('生成来源')} onClick={() => show(true)}>
        <Sprout />
        <span>{tr('来源')}</span>
      </button>
      {open && (
        <Sheet title={tr('生成来源')} close={() => show(false)}>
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
      toast(errorText(e), { kind: 'bad' })
    } finally {
      setResuming(false)
    }
  }
  const Mark = card.kind ? marks[card.kind] : Sprout
  const active = ['running', 'submitted', 'preparing'].includes(card.state)
  const fault = ['invalid', 'interrupted', 'failed'].includes(card.state)
  const params = [
    card.kind && models[card.kind],
    card.aspectRatio,
    card.spec,
    card.referenceCount ? card.referenceCount + ' 份参考' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <button className="seed-summary-body" onClick={open}>
        <span className="seed-summary-prompt">{card.promptPreview || card.phase}</span>
        <span className="seed-summary-meta">
          <Mark />
          <span className={fault ? 'seed-summary-issue' : undefined} title={params}>
            {active || fault ? card.phase : params || '检查种子文件'}
          </span>
          <b>
            {active ? '进度' : fault ? '详情' : '配方'}
            <ChevronRight />
          </b>
        </span>
      </button>
      {card.resume && card.jobId && (
        <button disabled={resuming} className="seed-summary-resume" onClick={() => void resume()}>
          <RefreshCw />{resuming ? tr('正在恢复') : '恢复查询原任务'}
        </button>
      )}
      <ShotLinkButton dir={dirOf(entry.path)} link={card.tableSource} seedId={card.seedId} />
    </>
  )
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
  const tr = useT()
  const panel = useRef<HTMLElement>(null)
  const [history, showHistory] = useState<HistoryView>()
  const mode = compact ? 'summary' : !entry.seed && !history ? 'actions' : 'detail'
  const media = mode === 'actions'
  const returnTo = useRef<HistoryView | undefined>(undefined)
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !engine) return
    // Measure only when the contents change. Pan and zoom share the canvas
    // renderer’s frame, including title bounds and the drag visibility state.
    const measure = () => ({ w: el.offsetWidth, h: el.offsetHeight })
    let size = measure()
    const observer = new ResizeObserver(() => { size = measure() })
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
  }, [mode])
  useLayoutEffect(() => {
    if (history) {
      returnTo.current = history
      panel.current?.querySelector<HTMLButtonElement>('.origin-close')?.focus({ preventScroll: true })
    } else if (returnTo.current) {
      panel.current?.querySelector<HTMLButtonElement>('[data-view="' + returnTo.current + '"]')?.focus({ preventScroll: true })
      returnTo.current = undefined
    }
  }, [history])
  return (
    <aside
      ref={panel}
      className={compact ? 'seed-summary' : media ? 'seed-media-actions' : 'seed-node-panel'}
      aria-label={compact ? '种子摘要' : media ? '素材操作' : history ? tr('生成来源') : '画布种子配方'}
      onKeyDown={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return
        if (mode === 'detail' && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c')
          event.stopPropagation()
        if (event.key === 'Escape' && mode === 'detail' && !event.defaultPrevented) {
          event.stopPropagation()
          event.preventDefault()
          if (history) showHistory(undefined)
          else close()
        }
      }}
    >
      {compact ? (
        <SeedSummary entry={entry} open={openRecipe} />
      ) : media ? (
        <MediaActions entry={entry} onHistory={showHistory} />
      ) : history ? (
        <div className="seed-inner">
          <div className="seed-row">
            <b>
              <Sprout />
              {tr('生成来源')}</b>
            <button className="origin-close" aria-label={tr('关闭面板')} onClick={() => showHistory(undefined)}>
              <X />
            </button>
          </div>
          <History key={entryRevision(entry)} entry={entry} view={history} />
        </div>
      ) : (
        <SeedDetail entry={entry} close={close} />
      )}
    </aside>
  )
}

export function SeedDetail({ entry, close }: { entry: Entry; close?: () => void }) {
  const tr = useT()
  const [seed, setSeed] = useState<Seed>(),
    [error, report] = useState(''),
    [busy, setBusy] = useState(false)
  const caps = useCapabilities()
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
      const file = current ?? entry
      if (file.size > seedLimit) throw Error('种子不能超过 128 KiB')
      const res = await fetch(source.contentUrl(file))
      if (!res.ok) throw Error('无法读取种子')
      const s = parseSeed(await res.text())
      if (!live) return
      setSeed(s)
      report('')
      const target = (await host.resolve(dir + '/' + (card?.result ?? s.outputName))).entry
      if (live) setLinked(target?.kind === 'file' ? target : undefined)
    }
    void read().catch((e) => {
      if (live) {
        setSeed(undefined)
        report(errorText(e))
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
      report(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const ready = card?.state === 'draft' && seed && canSubmit(caps, seed.kind, seed.references)
  const direct = ready && !linked && !!card && card.state === 'draft'
  const progress = card && ['running', 'submitted', 'preparing'].includes(card.state)
  return (
    <section className="seed-page">
      <div className="seed-inner">
        <div className="seed-row">
          <b>
            <Sprout />
            创作种子
          </b>
          {seed && card?.state === 'draft' && !card.jobId && !card.result && (
            <button
              className="seed-edit"
              disabled={busy}
              onClick={() => composeSeed({ dir, initial: seed, editPath: entry.path })}
            >
              <Pencil />
              {tr('编辑草稿')}</button>
          )}
          {direct && (
            <button
              className="seed-primary seed-submit-now"
              disabled={busy}
              aria-label={tr('开始生成')}
              onClick={() => run(() => seedHost.submit(entry.path, seed, useAgent.getState().activeId))}
            >
              {busy ? tr('提交中…') : tr('生成')} <ArrowUp />
            </button>
          )}
          {close ? (
            <button onClick={close} aria-label={tr('收起配方')}>
              <X />
            </button>
          ) : (
            <button onClick={() => useUi.getState().set({ preview: null })}>{tr('返回目录')}</button>
          )}
        </div>
        {seed && (
          <>
            <Recipe
              sourcePath={entry.path}
              seed={seed}
              dir={dir}
              base={card?.referenceBase}
              used={card?.state !== 'draft'}
            />
            <button onClick={() => void host.open(entry.path)}>
              {desktop ? '用默认应用打开种子' : '下载种子文件'}
            </button>
            <div className="seed-status">
              <b>{card?.phase ?? (siblings ? '无法确认种子状态' : '正在读取种子状态…')}</b>
              {!card ? null : progress ? (
                <small>
                  {desktop
                    ? card.kind === 'video' && card.state !== 'preparing'
                      ? '可以离开画布。重启客户端后会继续查询原任务。'
                      : '种子已锁定，请保持客户端运行。'
                    : '服务端正在生成，可以关闭网页，稍后回来查看。'}
                </small>
              ) : card?.resume ? (
                <button disabled={busy} onClick={() => run(() => seedHost.resume(card.jobId!))}>
                  恢复查询原任务
                </button>
              ) : card?.state === 'interrupted' ? (
                <small>暂时无法确认任务状态，请先核对原任务。</small>
              ) : linked && card?.result ? (
                <button className="seed-primary" onClick={() => useUi.getState().open([linked], 0)}>
                  {tr('查看成品')}</button>
              ) : card && card.state !== 'draft' ? (
                <small>这份种子已锁定。可用上方配方新建种子。</small>
              ) : linked ? (
                <>
                  <small>同目录已有 {linked.name}。确认关联会锁定种子，并保存配方和参考快照。</small>
                  <button
                    disabled={busy}
                    className="seed-primary"
                    onClick={() => run(() => seedHost.attach(entry.path, seed))}
                  >
                    关联已有成品
                  </button>
                </>
              ) : direct ? (
                <small>每份种子只能生成一次，修改后可另存新版本。</small>
              ) : (
                <small>
                  {seed.kind === 'audio' ? '独立音频暂不支持生成。' : '生成服务尚未配置。'}把{' '}
                  {seed.outputName} 放在同一目录即可关联。
                </small>
              )}
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {!seed && !error && '正在读取种子…'}
      </div>
    </section>
  )
}
