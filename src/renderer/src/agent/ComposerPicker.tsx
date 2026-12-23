import { native } from '../sources/runtime'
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
import { Check, Folder, Sparkles } from 'lucide-react'
import type { AgentReference } from '@core/agent'
import type { Skill } from '@core/skills'
import { useT } from '../preferences/i18n'
import { applicationSkills, personalSkills } from '../workbench/skillCatalog'
import { FileMark } from './AgentFiles'
import { relativeName } from './timeline'
import { matchFiles, suggestionQuery, type SuggestionQuery } from './composerSuggestions'
import './picker.css'

type Choice = { skill: Skill; file?: never } | { file: AgentReference; skill?: never }
type Options = {
  input: RefObject<HTMLTextAreaElement | null>
  scope: string
  text: string
  local?: { cwd: string; references: AgentReference[]; skill?: string }
  apply: (query: SuggestionQuery, choice: Choice) => number | undefined
}

export function useComposerPicker({ input, scope, text, local, apply }: Options) {
  const tr = useT()
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [request, setRequest] = useState<{ scope: string; text: string; query: SuggestionQuery }>()
  const [index, select] = useState(0)
  const [directory, setDirectory] = useState<{ files: AgentReference[]; partial?: boolean; failed?: boolean }>()
  const query = request?.scope === scope && request.text === text ? request.query : undefined
  const cwd = query?.kind === 'file' ? local?.cwd : undefined
  const desktop = !!local
  const skills = useMemo(
    () =>
      query?.kind === 'skill'
        ? [...personalSkills(), ...applicationSkills.filter((s) => (desktop || !s.output) && (native || !s.capture))]
        : [],
    [query?.kind, desktop]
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

  const choices = useMemo<Choice[]>(() => {
    if (!query) return []
    if (cwd) return matchFiles(directory?.files ?? [], cwd, query.value).map((file) => ({ file }))
    const needle = query.value.toLowerCase()
    const matches = skills.map((skill) => {
      const names = [skill.title, skill.id, tr(skill.title)].map((name) => name.toLowerCase())
      const rank = names.includes(needle)
        ? 0
        : names.some((name) => name.startsWith(needle))
          ? 1
          : names.some((name) => name.includes(needle))
            ? 2
            : tr(skill.summary).toLowerCase().includes(needle)
              ? 3
              : -1
      return { skill, rank }
    })
    return matches.filter((item) => item.rank >= 0).sort((a, b) => a.rank - b.rank)
  }, [query, cwd, directory, skills, tr])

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
    setRequest({ scope, query: q, text: el.value })
    select(0)
  }
  function pick(option: Choice) {
    const el = input.current
    if (!el || !query || el.value !== text || el.selectionStart !== query.to || el.selectionEnd !== query.to)
      return close()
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
    ? tr('没有匹配的技能')
    : !directory
      ? tr('读取中…')
      : directory.failed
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
        <span>{label}</span>
        <span>{cwd && directory?.partial ? tr('仅显示部分目录内容') : tr('↑↓ 选择 · Esc 关闭')}</span>
      </div>
      <div role="listbox" id={id} aria-label={label}>
        {choices.map(({ file, skill }, i) => {
          const title = file ? file.name : skill.group === '我的' ? skill.title : tr(skill.title)
          const detail = file
            ? relativeName(cwd!, file.path)
            : skill.group === '我的'
              ? skill.summary
              : tr(skill.summary)
          const used = file
            ? local?.references.some((item) => item.path === file.path)
            : local?.skill === skill.title
          return (
            <div
              key={file?.path ?? skill?.id}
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
                <strong>{title}</strong>
                {detail !== title && (
                  <small dir={file ? 'rtl' : 'auto'}>
                    <bdi>{detail}</bdi>
                  </small>
                )}
              </span>
              {used && <Check />}
            </div>
          )
        })}
      </div>
      {!choices.length && <div role="status">{empty}</div>}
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
