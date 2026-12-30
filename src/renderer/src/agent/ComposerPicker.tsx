import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { Check, ChevronLeft, ChevronRight, Folder, Sparkles } from 'lucide-react'
import type { AgentReference } from '@core/agent'
import type { SkillInfo } from '@core/skills'
import { useT } from '../preferences/i18n'
import { loadSkills, useSkills } from '../workbench/skillCatalog'
import { FileMark } from './AgentFiles'
import { relativeName } from './timeline'
import { filesIn, folderAbove, matchFiles, replaceSuggestion, suggestionQuery, type SuggestionQuery } from './composerSuggestions'
import './picker.css'

/** whole: the opened folder itself, rather than a way into it. */
type Choice = { skill: SkillInfo; file?: never; whole?: never } | { file: AgentReference; whole?: boolean; skill?: never }
type Listing = { files: AgentReference[]; partial?: boolean; failed?: boolean }
type Options = {
  input: RefObject<HTMLTextAreaElement | null>
  scope: string
  text: string
  /** edit replaces the text while the list stays open. */
  local?: { cwd: string; references: AgentReference[]; skill?: string; edit: (text: string) => void }
  apply: (query: SuggestionQuery, choice: Choice) => number | undefined
}

export function useComposerPicker({ input, scope, text, local, apply }: Options) {
  const tr = useT()
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [request, setRequest] = useState<{ scope: string; text: string; query: SuggestionQuery; folder?: AgentReference }>()
  const [index, select] = useState(0)
  const [directory, setDirectory] = useState<Listing>()
  const [inside, setInside] = useState<Listing & { path: string }>()
  const current = request?.scope === scope && request.text === text ? request : undefined
  const query = current?.query, folder = current?.folder
  const cwd = query?.kind === 'file' ? local?.cwd : undefined
  const all = useSkills((s) => s.list), asking = query?.kind === 'skill'
  // Folders change without telling. What is there now shows at once, and what is new a moment later.
  useEffect(() => { if (asking) void loadSkills().catch(() => {}) }, [asking])
  const skills = useMemo(
    () => asking ? all.filter((s) => !s.problem) : [],
    [asking, all]
  )

  useEffect(() => {
    if (!cwd) return
    let stale = false
    void Promise.resolve()
      .then(() => window.desktop.agent.referenceFiles(cwd))
      .then(
        (result) => {
          if (!stale) setDirectory(result)
        },
        () => {
          if (!stale) setDirectory({ files: [], failed: true })
        }
      )
    return () => {
      stale = true
      setDirectory(undefined)
    }
  }, [cwd, scope])

  // The first listing stops somewhere in a very large project, so a folder opened there is read on its own.
  const unread = directory?.partial ? folder?.path : undefined
  useEffect(() => {
    if (!unread) return
    let stale = false
    window.desktop.agent.referenceFiles(unread).then(
      (result) => { if (!stale) setInside({ ...result, path: unread }) },
      () => { if (!stale) setInside({ files: [], failed: true, path: unread }) }
    )
    return () => { stale = true }
  }, [unread])
  const listing = unread ? (inside?.path === unread ? inside : undefined) : directory

  const choices = useMemo<Choice[]>(() => {
    if (!query) return []
    if (cwd && folder) {
      const files = listing?.files ?? []
      return query.value
        ? matchFiles(filesIn(files, folder.path, true), folder.path, query.value).map((file) => ({ file }))
        : [{ file: folder, whole: true }, ...filesIn(files, folder.path).slice(0, 200).map((file) => ({ file }))]
    }
    if (cwd) return matchFiles(directory?.files ?? [], cwd, query.value).map((file) => ({ file }))
    const needle = query.value.toLowerCase()
    // Those not installed come up when somebody looks for one, and while there is nothing else.
    const known = skills.filter((skill) => skill.scope !== 'library')
    const matches = (needle || !known.length ? skills : known).map((skill) => {
      const names = [skill.title, skill.slug ?? '', ...(skill.scope === 'library' ? [tr(skill.title)] : [])].map((name) => name.toLowerCase())
      const rank = names.includes(needle)
        ? 0
        : names.some((name) => name.startsWith(needle))
          ? 1
          : names.some((name) => name.includes(needle))
            ? 2
            : skill.summary.toLowerCase().includes(needle)
              ? 3
              : -1
      return { skill, rank }
    })
    return matches.filter((item) => item.rank >= 0).sort((a, b) => a.rank - b.rank)
  }, [query, cwd, folder, directory, listing, skills, tr])

  // The dock scrolls independently. A top-layer popover keeps the list above it
  // without resizing the conversation or moving focus away from the IME.
  const open = !!query
  useLayoutEffect(() => {
    const node = panel.current,
      anchor = input.current?.closest('.agent-composer')
    if (!node || !anchor) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      node.style.left = rect.left + 'px'
      node.style.width = rect.width + 'px'
      node.style.bottom = window.innerHeight - rect.top + 7 + 'px'
      node.style.maxHeight = Math.min(310, Math.max(80, rect.top - 16)) + 'px'
    }
    place()
    node.showPopover()
    const resize = new ResizeObserver(place)
    resize.observe(anchor)
    window.addEventListener('resize', place)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', place)
      if (node.matches(':popover-open')) node.hidePopover()
    }
  }, [open, input])

  useLayoutEffect(() => {
    panel.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, choices])

  function close() {
    setRequest(undefined)
  }
  function update(el: HTMLTextAreaElement) {
    const q = suggestionQuery(el.value, el.selectionStart, el.selectionEnd)
    if (!q || (q.kind === 'file' && !local?.cwd)) return close()
    // Typing after the same @ searches in the folder that is open.
    setRequest({ scope, query: q, text: el.value, folder: q.kind === 'file' && query?.from === q.from ? folder : undefined })
    select(0)
  }
  /** Shows what a folder holds, or the start again without one. What was typed to find it has done its job. */
  function enter(next?: AgentReference) {
    const el = input.current
    if (!query || !local || !el) return
    const { text: rest, caret } = replaceSuggestion(text, query, '@')
    if (rest !== text) {
      local.edit(rest)
      requestAnimationFrame(() => {
        if (document.activeElement === el) el.setSelectionRange(caret, caret)
      })
    }
    setRequest({ scope, text: rest, folder: next, query: { kind: 'file', from: query.from, to: caret, value: '' } })
    select(0)
  }
  function leave() {
    const above = folder && cwd && folderAbove(folder.path, cwd)
    enter(above ? { path: above, name: above.split(/[\\/]/).at(-1)!, kind: 'dir' } : undefined)
  }
  function pick(option: Choice) {
    const el = input.current
    if (!el || !query || el.value !== text || el.selectionStart !== query.to || el.selectionEnd !== query.to)
      return close()
    if (option.file?.kind === 'dir' && !option.whole) return enter(option.file)
    const caret = apply(query, option)
    close()
    if (caret !== undefined)
      requestAnimationFrame(() => {
        if (document.activeElement === el) el.setSelectionRange(caret, caret)
      })
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!query || event.nativeEvent.isComposing) return false
    const key = event.key
    if (key === 'Backspace' && folder && !query.value && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      leave()
      return true
    }
    if (
      event.shiftKey ||
      !['Escape', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab'].includes(key) ||
      (key === 'Tab' && !choices.length)
    ) {
      if (['ArrowLeft', 'ArrowRight', 'End', 'Home', 'Tab'].includes(key)) close()
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    if (key === 'Escape') close()
    else if (key === 'Enter' || key === 'Tab') {
      if (choices[index]) pick(choices[index])
    } else if (choices.length) select((index + choices.length + (key === 'ArrowUp' ? -1 : 1)) % choices.length)
    return true
  }

  const label = cwd ? tr('引用工作目录中的文件') : tr('选择技能')
  const empty = !cwd
    ? tr(skills.length ? '没有匹配的技能' : '还没有技能，可以在技能中心新建或导入')
    : !listing
      ? tr('读取中…')
      : listing.failed
        ? tr('无法读取工作目录')
        : tr('没有匹配的文件')
  const menu = query && (
    <div
      popover="manual"
      className="composer-picker"
      ref={panel}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="picker-heading">
        {folder ? (
          <button type="button" title={tr('返回上级')} onClick={leave}>
            <ChevronLeft />
            <bdi>{relativeName(cwd!, folder.path)}</bdi>
          </button>
        ) : (
          <span>{label}</span>
        )}
        <span>{cwd && listing?.partial ? tr('仅显示部分目录内容') : tr('↑↓ 选择 · Esc 关闭')}</span>
      </div>
      <div role="listbox" id={id} aria-label={label}>
        {choices.map(({ file, whole, skill }, i) => {
          const title = file ? file.name : skill.scope === 'library' ? tr(skill.title) : skill.title
          const detail = whole
            ? tr('引用整个文件夹')
            : file
            ? relativeName(cwd!, file.path)
            : skill.scope === 'library' ? tr(skill.summary) : skill.summary
          const used = file
            ? local?.references.some((item) => item.path === file.path)
            : local?.skill === skill.title
          return (
            <div
              key={(whole ? '.' : '') + (file?.path ?? skill?.id)}
              id={id + i}
              role="option"
              aria-selected={index === i}
              title={detail}
              onClick={() => pick(choices[i])}
            >
              {!file ? (
                <span className="picker-symbol">
                  <Sparkles />
                </span>
              ) : file.kind === 'dir' ? (
                <span className="picker-symbol">
                  <Folder />
                </span>
              ) : (
                <FileMark path={file.path} name={file.name} />
              )}
              <span className="picker-body">
                <strong>{title}{skill && skill.scope !== 'user' && <em>{tr(skill.scope === 'project' ? '项目' : '安装并使用')}</em>}</strong>
                {detail !== title && (
                  <small dir={file && !whole ? 'rtl' : 'auto'}>
                    <bdi>{detail}</bdi>
                  </small>
                )}
              </span>
              {used && <Check />}
              {file?.kind === 'dir' && !whole && <ChevronRight className="picker-into" />}
            </div>
          )
        })}
      </div>
      {(!choices.length || (folder && (!listing || listing.failed))) && <div role="status">{empty}</div>}
    </div>
  )
  return {
    menu,
    update,
    close,
    keyDown,
    controls: query ? id : undefined,
    active: choices[index] ? id + index : undefined,
  }
}
