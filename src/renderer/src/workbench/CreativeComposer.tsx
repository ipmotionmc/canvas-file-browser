import { useComposerPicker } from '../agent/ComposerPicker'
import { replaceSuggestion } from '../agent/composerSuggestions'
import { useT } from '../preferences/i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Sparkles, AtSign, ArrowUp, Cloud, Folder, LoaderCircle, Square, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { imageMentions, imageQuery } from '@core/creative'
import { directorySource } from '../sources/runtime'
import { rpc } from '../sources/cloud'
import { toast } from '../ui/ops'
import { listenForReference } from './agentReference'
import { useEntries } from './Directory'

interface Props {
  draft: string
  attached?: Entry
  edit: (text: string, file?: Entry) => void
  dir?: Entry | null
  available: boolean
  activeId: string | null
  disabled: boolean
  saving: boolean
  running: boolean
  offline: boolean
  save: () => Promise<void>
}
type Query = { from: number; to: number; value: string }

export function CreativeComposer({
  draft,
  edit,
  attached,
  dir,
  available,
  activeId,
  disabled,
  saving,
  running,
  offline,
  save,
}: Props) {
  const tr = useT()
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useComposerPicker({
    input, text: draft, scope: JSON.stringify([activeId, dir?.path]),
    apply(range, { skill }) {
      if (!skill) return
      const next = replaceSuggestion(draft, range, skill.instructions + '\n')
      if (next.text.length > input.current!.maxLength) {
        toast(tr('内容过长，请先精简草稿'), { kind: 'bad' })
        return
      }
      edit(next.text, attached)
      return next.caret
    },
  })
  const [query, setQuery] = useState<Query>()
  const [dismissed, dismiss] = useState<string>()
  const [index, select] = useState(0)
  const [stopping, stop] = useState(false)
  const mentions = available ? imageMentions(draft) : []
  const first = mentions[0]
  const items = useEntries(available && (query || (first && !attached)) ? dir?.path : undefined)
  const pictures = items?.filter((e) => e.fileType === 'image' && !e.name.includes('」'))
  const picked = attached ?? (first && pictures?.find((e) => e.name === first.name))
  const options = query
    ? pictures?.filter((e) => e.name.toLowerCase().includes(query.value.toLowerCase())).slice(0, 40)
    : undefined
  const conflict = mentions.some((m) => m.name !== first.name)
  const unmatched = !!(available && first && pictures && !picked)
  // Losing focus to the canvas or another window must not turn the next
  // confirmation keystroke into a send of an unfinished @ query.
  const pending = available && draft !== dismissed && !!imageQuery(draft, draft.length)
  useEffect(() => {
    if (!query) return
    const outside = (event: PointerEvent) => {
      if (!input.current?.form?.contains(event.target as Node)) setQuery(undefined)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [query])
  useEffect(() => {
    if (!running) stop(false)
  }, [running])
  useEffect(() => {
    document.getElementById('ref-option-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, query, items])
  useLayoutEffect(() => {
    const el = input.current!
    const resize = () => {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [draft])
  function show(value: string, caret: number) {
    dismiss(undefined)
    select(0)
    setQuery(imageQuery(value, caret))
  }
  function replace(range: Query | { from: number; to: number }, file?: Entry) {
    let before = draft.slice(0, range.from),
      after = draft.slice(range.to)
    if (file && first && first.to <= range.from)
      before = before.slice(0, first.from) + before.slice(first.to).trimStart()
    if (file && first && first.from >= range.to)
      after = draft.slice(range.to, first.from) + draft.slice(first.to)
    dismiss(undefined)
    const token = file ? '@「' + file.name + '」 ' : ''
    edit(before + token + after.trimStart(), file)
    setQuery(undefined)
    requestAnimationFrame(() => {
      const pos = before.length + token.length
      input.current?.focus()
      input.current?.setSelectionRange(pos, pos)
    })
  }
  useLayoutEffect(() => {
    if (!available || disabled) return
    return listenForReference((file) => {
      const end = draft.length
      replace(first ?? query ?? { from: end, to: end }, file)
    })
  })
  async function cancel() {
    if (!activeId || stopping) return
    stop(true)
    try {
      await rpc('stopCreativeTurn', activeId)
    } catch {
      stop(false)
      toast(tr('停止失败，请重试'), { kind: 'bad' })
    }
  }
  const hint = offline
    ? tr('连接中断，正在重试。无需重新发送。')
    : unmatched
      ? tr('当前目录找不到这张图，请重新选择。')
      : query && pending
        ? tr('回车选择图片 · Esc 保留为普通文字')
        : conflict
          ? tr('每轮支持一张参考图，请保留一张。')
          : !available
            ? tr('Agent 尚未连接，保存的消息不会执行。')
            : running
              ? tr('停止后，已提交的生成任务仍会继续。')
              : tr('/ 技能 · @ 引用图片 · Shift + Enter 换行')
  return (
    <div className="agent-dock">
      <form
        className="agent-composer"
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setQuery(undefined)
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (pending) {
            show(draft, draft.length)
            input.current?.focus()
            return
          }
          if (!conflict && !unmatched) {
            setQuery(undefined)
            void save()
          }
        }}
      >
        {query && (
          <div className="mention-menu" onMouseDown={(e) => e.preventDefault()}>
            <header>
              {first ? tr('替换参考图') : tr('引用图片')}
              <small>{dir?.name}</small>
            </header>
            <div role="listbox" id="ref-options" aria-label={tr('当前目录的图片')}>
              {options?.map((file, i) => (
                <button
                  key={file.id}
                  type="button"
                  id={'ref-option-' + i}
                  role="option"
                  aria-selected={index === i}
                  onClick={() => replace(query, file)}
                >
                  <img alt="" src={directorySource.contentUrl(file)} loading="lazy" />
                  <span>{file.name}</span>
                </button>
              ))}
              {!options?.length && (
                <p>{!items ? tr('读取中…') : query.value ? tr('找不到匹配的图片') : tr('当前目录里还没有图片')}</p>
              )}
            </div>
          </div>
        )}
        {first && (
          <div className="reference-picked">
            {picked && <img alt="" src={directorySource.contentUrl(picked)} />}
            <span title={picked?.path}>{first.name}</span>
            {pictures && !picked && <small>{tr('未找到')}</small>}
            <button type="button" title={tr('移除参考图')} onClick={() => replace(first)}>
              <X />
            </button>
          </div>
        )}
        {picker.menu}
        <textarea
          id="agent-prompt"
          rows={2}
          maxLength={10000}
          ref={input}
          aria-label={tr('会话内容')}
          aria-autocomplete="list"
          onBlur={picker.close}
          aria-controls={query ? 'ref-options' : picker.controls}
          aria-activedescendant={options?.[index] ? 'ref-option-' + index : picker.active}
          placeholder={
            running ? tr('可以先写下一个想法…') : activeId ? tr('继续补充创作要求…') : tr('描述你想创作的画面…')
          }
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            edit(e.target.value)
            if (available) show(e.target.value, e.target.selectionStart)
            picker.update(e.currentTarget)
          }}
          onClick={(e) => {
            if (available) show(draft, e.currentTarget.selectionStart)
            picker.update(e.currentTarget)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || picker.keyDown(e)) return
            if (query) {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                dismiss(draft)
                setQuery(undefined)
                return
              }
              if (options?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                select((index + options.length + (e.key === 'ArrowDown' ? 1 : -1)) % options.length)
                return
              }
              if (options?.[index] && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
                e.preventDefault()
                replace(query, options[index])
                return
              }
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) setQuery(undefined)
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (query) return
              if (pending) show(draft, draft.length)
              else if (!running && !conflict && !unmatched) void save()
            }
          }}
        />
        <footer>
          {available && (
            <button
              type="button"
              className="mention-toggle"
              title={tr('引用当前目录图片')}
              aria-expanded={!!query}
              disabled={disabled}
              onClick={() => {
                const el = input.current!
                select(0)
                setQuery(
                  query
                    ? undefined
                    : { from: first?.from ?? el.selectionStart, to: first?.to ?? el.selectionEnd, value: '' }
                )
                el.focus()
              }}
            >
              <AtSign />
            </button>
          )}
          {available && (
            <span className="creative-model">
              <Sparkles />
              Codex
            </span>
          )}
          <span className="creative-directory" title={dir?.path}>
            {available ? (
              <>
                <Folder />
                <span>{dir?.name}</span>
              </>
            ) : (
              <>
                <Cloud />
                {tr('云端')}</>
            )}
          </span>
          {running ? (
            <button type="button" className="creative-stop" disabled={stopping} onClick={() => void cancel()}>
              <Square />
              {stopping ? tr('停止中') : tr('停止')}
            </button>
          ) : (
            <button
              className="creative-send"
              disabled={disabled || !draft.trim() || conflict || unmatched || pending || (available && !dir)}
            >
              {saving ? (
                <>
                  <LoaderCircle />
                  {tr('发送中')}</>
              ) : available ? (
                <>
                  <ArrowUp />
                  {tr('发送')}</>
              ) : (
                tr('保存到会话')
              )}
            </button>
          )}
        </footer>
      </form>
      <div className="cloud-hint" data-warning={offline || conflict || unmatched}>
        {hint}
      </div>
    </div>
  )
}
