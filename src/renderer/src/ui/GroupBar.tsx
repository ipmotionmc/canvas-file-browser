import { useT } from '../preferences/i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  FolderPlus,
  Sparkles,
  ChevronDown,
  Columns2,
  ImageIcon,
  Film,
  X,
  Heading,
  AlignStartVertical,
  AlignStartHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
} from 'lucide-react'
import { canCompose } from '@core/seedSelection'
import { composeMedia } from '../workbench/composeMedia'
import { SelectionCompare } from '../workbench/MediaCompare'
import { engine } from '../App'
import { createFileGroup } from './ops'
import { useUi } from './store'
import { referenceEntries } from '../agent/actions'
import { desktop, host } from '../sources/runtime'
import { groupNameError, parentPath } from '@core/fileGroup'
import { groupBarPosition } from '../canvas/selectionLayout'
import './groupBar.css'

const actions = [
  ['left', '左对齐', AlignStartVertical],
  ['top', '顶部对齐', AlignStartHorizontal],
  ['horizontal', '水平等距', AlignHorizontalSpaceBetween],
  ['vertical', '垂直等距', AlignVerticalSpaceBetween],
] as const

export function GroupBar() {
  const tr = useT()
  const entries = useUi((s) => s.multiSelection)
  const busy = useUi((s) => s.fileBusy || s.layoutEdit.busy)
  const layout = useUi((s) => s.layoutEdit.active)
  const draft = useUi((s) => s.seedDraft)
  const form = useRef<HTMLFormElement>(null)
  const namePanel = useRef<HTMLDivElement>(null)
  const [compare, showCompare] = useState(false)
  const [error, setError] = useState('')
  const [naming, setNaming] = useState(false)
  const visible = entries.length >= 2 && !draft
  const selection = JSON.stringify(entries.map((file) => file.id))
  useLayoutEffect(() => {
    const bar = form.current
    if (!visible || !bar || !engine) return
    const panel = namePanel.current
    // Measure on content changes only. Camera motion just updates the transform.
    let width = bar.offsetWidth, height = bar.offsetHeight, nameHeight = panel?.offsetHeight ?? 0
    const observer = new ResizeObserver(() => {
      width = bar.offsetWidth
      height = bar.offsetHeight
      nameHeight = panel?.offsetHeight ?? 0
    })
    observer.observe(bar)
    if (panel) observer.observe(panel)
    const unsubscribe = engine.subscribeSelectionFrame((frame, w, h, titles) => {
      const { x, y, openDown } = groupBarPosition(frame, w, h, width, height, nameHeight, titles)
      const transform = 'translate3d(' + x + 'px, ' + y + 'px, 0px)'
      if (bar.style.transform !== transform) bar.style.transform = transform
      if (panel) panel.classList.toggle('open-down', openDown)
    })
    return () => { unsubscribe(); observer.disconnect() }
  }, [visible, selection, naming])
  useEffect(() => {
    setError('')
    setNaming(false)
    showCompare(false)
  }, [visible, selection])
  useEffect(() => {
    if (!naming) return
    const outside = (e: PointerEvent) => {
      if (!form.current?.contains(e.target as Node)) setNaming(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [naming])
  useEffect(() => {
    if (!visible) return
    const group = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.defaultPrevented ||
        event.repeat ||
        event.shiftKey || event.altKey || compare ||
        !engine?.keyboardEnabled ||
        engine.layoutEditor.interacting
      )
        return
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'g') return
      const target = event.target as HTMLElement
      if (
        !form.current?.contains(target) &&
        target.closest?.('input,textarea,select,[contenteditable="true"]')
      )
        return
      event.preventDefault()
      form.current?.requestSubmit()
    }
    window.addEventListener('keydown', group)
    return () => window.removeEventListener('keydown', group)
  }, [visible, compare])
  if (!visible) return null
  const parent = parentPath(entries[0].path)
  const mixed = entries.some((e) => parentPath(e.path) !== parent)
  const pair =
    entries.length === 2 && entries.every((file) => file.fileType === 'image' || file.fileType === 'video')
  const image = canCompose('image', entries)
  const video = canCompose('video', entries)
  const paired = entries.some((e) => e.seedSlot)
  const shortcut = host.platform === 'darwin' ? '⌘G' : 'Ctrl+G'
  return (
    <form
      ref={form}
      className="group-bar hud"
      aria-label={tr('多选操作')}
      key={entries[0].path}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'Escape') return
        event.stopPropagation()
        if (naming) setNaming(false)
        else engine?.clearSelection()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (mixed || busy || engine?.layoutEditor.interacting) return
        const input = event.currentTarget.elements.namedItem('folder') as HTMLInputElement | null
        const name = input?.value.trim() ?? ''
        const message = name && groupNameError(name)
        if (input && message) {
          setError(message)
          input.focus()
          return
        }
        void createFileGroup(name)
      }}
    >
      <span className="selection-count" title={paired ? tr('打组会一并移动生成记录') : undefined}>
        {tr('已选')}{entries.length} {' ' + tr('项')}
      </span>
      {(desktop || pair || image || video) && (
        <div className="selection-create" role="group" aria-label={tr('选区创作')}>
          {desktop && (
            <button type="button" disabled={busy} aria-label={tr('交给 Agent')}
              title={tr('将选中项引用到对话，保留当前草稿')}
              onClick={() => referenceEntries(entries)}>
              <Sparkles size={15} /><span>{tr('交给 Agent')}</span>
            </button>
          )}
          {pair && (
            <button type="button" title={tr('对比')} aria-label={tr('对比')} onClick={() => showCompare(true)}>
              <Columns2 size={15} />
              <span>{tr('对比')}</span>
            </button>
          )}
          {image && (
            <button
              type="button"
              disabled={busy}
              aria-label={tr('生图')}
              title={'引用所选图片，保存到 ' + parent}
              onClick={() => composeMedia('image', entries)}
            >
              <ImageIcon size={15} />
              <span>{tr('生图')}</span>
            </button>
          )}
          {video && (
            <button
              type="button"
              disabled={busy}
              aria-label={tr('生视频')}
              title={'引用所选素材，保存到 ' + parent}
              onClick={() => composeMedia('video', entries)}
            >
              <Film size={15} />
              <span>{tr('生视频')}</span>
            </button>
          )}
          {pair && compare && <SelectionCompare files={entries} close={() => showCompare(false)} />}
        </div>
      )}
      {mixed ? (
        <small>{tr('跨目录选择无法打组')}</small>
      ) : (
        <>
          {layout && (
            <div className="group-align" role="group" aria-label={tr('选区排版')}>
              {actions.map(([action, label, Icon]) => (
                <button
                  type="button"
                  disabled={busy}
                  title={tr(label)}
                  aria-label={tr(label)}
                  key={action}
                  onClick={() => void engine?.arrangeSelection(action, form.current?.offsetHeight)}
                >
                  <Icon size={15} />
                </button>
              ))}
              <button type="button" disabled={busy} className="group-title" title={tr('画出分区并写标题，不移动文件')} aria-label={tr('加标题')}
                onClick={() => engine?.addSection()}>
                <Heading size={15} /><span>{tr('加标题')}</span>
              </button>
            </div>
          )}
          {naming && (
            <div className="group-name" ref={namePanel}>
              <input
                name="folder" autoFocus autoComplete="off" disabled={busy}
                aria-invalid={!!error}
                aria-describedby={error ? 'group-name-error' : undefined}
                onChange={() => setError('')}
                placeholder={tr('新建分组')} aria-label={tr('分组文件夹名称')}
              />
              <button type="submit" disabled={busy}>{tr('确认打组')}</button>
              {error && <small role="alert" id="group-name-error">{error}</small>}
            </div>
          )}
          <div className="group-primary">
            <button type="submit" disabled={busy} aria-label={tr('打组')}
              title={tr('移入新文件夹') + ' · ' + shortcut}>
              <FolderPlus size={15} /> {' ' + tr('打组') + ' '}<kbd>{shortcut}</kbd>
            </button>
            <button type="button" disabled={busy} aria-expanded={naming}
              title={tr('命名并打组')} aria-label={tr('命名并打组')}
              onClick={() => { setError(''); setNaming(!naming) }}>
              <ChevronDown size={14} />
            </button>
          </div>
        </>
      )}
      <button type="button" aria-label={tr('取消多选')} onClick={() => engine?.clearSelection()}>
        <X size={15} />
      </button>
    </form>
  )
}
