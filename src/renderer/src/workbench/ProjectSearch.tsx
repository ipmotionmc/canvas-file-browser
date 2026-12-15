import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  List,
  File,
  FileText,
  Film,
  Folder,
  Image,
  LoaderCircle,
  Music2,
  Search,
  Sprout,
  Table2,
  X,
} from 'lucide-react'
import {
  fields,
  kinds,
  states,
  type SearchOptions,
  type SearchHit,
  type SearchPage,
} from '@core/projectSearch'
import { isCsv } from '@core/csvTable'
import { isTextual, type Entry } from '@core/types'
import { seedStatusLabel } from '@core/seed'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { host } from '../sources/runtime'
import { useAgent } from '../agent/store'
import { useUi } from '../ui/store'
import { jumpToPath } from '../ui/ops'
import { engine } from '../App'
import './projectSearch.css'

const names = {
  field: { all: '全部内容', name: '名称', body: '文件正文', prompt: '提示词', reference: '参考素材' },
  kind: {
    all: '所有类型',
    dir: '文件夹',
    image: '图片',
    video: '视频',
    audio: '音频',
    table: '表格',
    text: '文本与代码',
    seed: '种子文件',
  },
  state: { all: '生成状态', draft: '草稿', running: '生成中', failed: '异常或中断', completed: '已完成' },
}
const empty: SearchPage = { hits: [], scanned: 0, truncated: 0, unreadable: 0 }
function ResultIcon({ hit }: { hit: SearchHit }) {
  const { item, seed } = hit
  const Icon = seed
    ? Sprout
    : item.kind === 'dir'
      ? Folder
      : isCsv(item.name)
        ? Table2
        : item.fileType === 'image'
          ? Image
          : item.fileType === 'audio'
            ? Music2
            : item.fileType === 'video'
              ? Film
              : isTextual(item.fileType)
                ? FileText
                : File
  return <Icon aria-hidden />
}
function Match({ text, query }: { text: string; query: string }) {
  const start = text.toLowerCase().indexOf(query.toLowerCase())
  if (!query || start < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, start + query.length)}</mark>
      {text.slice(start + query.length)}
    </>
  )
}
export function ProjectSearch({ root, dir, close }: { root: Entry; dir: Entry; close: () => void }) {
  const t = useT()
  const hidden = usePreferences((s) => s.settings.hiddenFolders)
  const [path, scope] = useState(root.path)
  const [query, edit] = useState('')
  const [field, setField] = useState<SearchOptions['field']>('all')
  const [kind, setKind] = useState<SearchOptions['kind']>('all')
  const [state, setState] = useState<SearchOptions['state']>('all')
  const [page, update] = useState(empty)
  const [active, select] = useState(0)
  const [expanded, expand] = useState(true)
  const [located, locate] = useState<number | null>(null)
  const jumping = useUi((s) => s.pathJumping)
  const panel = useRef<HTMLDivElement>(null)
  const [pending, queue] = useState<number | null>(null)
  const nextPage = useRef(false)
  const [busy, working] = useState(false)
  const [failed, fail] = useState(false)
  const [retry, restart] = useState(0)
  const [composing, compose] = useState(false)
  const more = useRef<(() => void) | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const term = query.trim()
  const idle = !term && field === 'all' && kind === 'all' && state === 'all'
  useEffect(() => {
    select(0)
    locate(null)
    queue(null)
    nextPage.current = false
    update(empty)
    fail(false)
    working(!idle && !composing)
    if (idle || composing) return
    let stopped = false,
      cursor: string | undefined
    let hits: SearchHit[] = []
    function cancel() {
      if (cursor) void host.searchProject({ cursor, cancel: true }).catch(() => {})
    }
    async function load() {
      working(true)
      const target = hits.length + 80
      try {
        do {
          const request = cursor ? { cursor } : { path, hidden, query: term, kind, state, field }
          cursor = undefined
          const result = await host.searchProject(request)
          cursor = result.cursor
          if (stopped) {
            cancel()
            return
          }
          hits = hits.concat(result.hits)
          update({ ...result, hits })
        } while (cursor && hits.length < target)
      } catch {
        if (!stopped) {
          fail(true)
          expand(true)
          update((current) => ({ ...current, cursor: undefined }))
        }
      } finally {
        if (!stopped) working(false)
      }
    }
    more.current = load
    const timer = setTimeout(load, term ? 200 : 0)
    return () => {
      clearTimeout(timer)
      stopped = true
      more.current = undefined
      cancel()
    }
  }, [path, hidden, term, kind, state, field, idle, retry, composing])
  useEffect(() => {
    if (expanded) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active, expanded])
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (panel.current?.contains(target) || target.closest?.('.project-search-open,dialog')) return
      if (idle) close()
      else expand(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [idle, close])
  const current = page.hits[active]
  const open = (index: number) => {
    if (!page.hits[index] || useUi.getState().root?.path !== root.path) return
    nextPage.current = false
    queue(index)
    select(index)
    locate(index)
    expand(false)
    input.current?.focus({ preventScroll: true })
  }
  // Coalesce rapid clicks while a nested directory or thumbnail is loading.
  useEffect(() => {
    if (jumping || pending == null) return
    const hit = page.hits[pending]
    if (!hit) return
    engine?.closeReader()
    if (useAgent.getState().view === 'conversation') useAgent.getState().setView('split')
    useUi
      .getState()
      .set({ mode: 'canvas', preview: null, pathEditing: null, canvasPanel: null, inspectorOpen: false })
    const id = requestAnimationFrame(() => {
      if (useUi.getState().root?.path !== root.path || useUi.getState().pathJumping) return
      queue(null)
      void jumpToPath(hit.item.path)
    })
    return () => cancelAnimationFrame(id)
  }, [jumping, pending, root.path, page.hits])
  const step = (delta: number) => {
    const n = page.hits.length
    if (!n) return
    if (delta < 0) nextPage.current = false
    const index = located ?? (delta > 0 ? -1 : 0)
    if (delta > 0 && index === n - 1 && (page.cursor || busy)) {
      nextPage.current = true
      if (!busy) more.current?.()
      return
    }
    open((index + delta + n) % n)
  }
  useEffect(() => {
    if (!nextPage.current || located === null || failed) return
    if (page.hits.length > located + 1 || (!busy && !page.cursor)) {
      nextPage.current = false
      open((located + 1) % page.hits.length)
    }
  }, [page, busy, located, failed])
  return (
    <div
      className="project-find"
      role="search"
      aria-label={t('搜索项目')}
      data-expanded={expanded}
      ref={panel}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (e.key === 'F3' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g')) {
          e.preventDefault()
          step(e.shiftKey ? -1 : 1)
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault()
          expand(true)
          input.current?.select()
        }
      }}
    >
      <div className="ps-input">
        {busy ? <LoaderCircle className="ps-spin" aria-hidden /> : <Search aria-hidden />}
        <input
          type="search"
          autoFocus
          ref={input}
          placeholder={t(
            field !== 'all'
              ? names.field[field]
              : state !== 'all'
                ? names.state[state]
                : kind !== 'all'
                  ? names.kind[kind]
                  : expanded
                    ? '搜索名称、正文、提示词或参考素材'
                    : '搜索项目'
          )}
          aria-label={t('搜索项目')}
          maxLength={256}
          value={query}
          onClick={() => expand(true)}
          onSelect={(e) => {
            if (e.currentTarget.selectionEnd !== e.currentTarget.selectionStart) expand(true)
          }}
          onChange={(e) => {
            expand(true)
            edit(e.target.value)
          }}
          role="combobox"
          aria-controls="ps-results"
          aria-expanded={expanded}
          aria-activedescendant={expanded && current ? 'ps-' + active : undefined}
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (current && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
              e.preventDefault()
              if (!expanded || e.shiftKey) step(e.shiftKey || e.key === 'ArrowUp' ? -1 : 1)
              else if (e.key === 'Enter') open(active)
              else select((active + (e.key === 'ArrowDown' ? 1 : -1) + page.hits.length) % page.hits.length)
            }
          }}
        />
        {!idle && (
          <span className="ps-count" aria-live="polite">
            {located !== null && located + 1 + ' / '}
            {page.hits.length}
            {page.cursor ? '+' : ''}
          </span>
        )}
        <button
          className="ps-prev"
          title={t('上一项')}
          aria-label={t('上一项')}
          disabled={!current}
          onClick={() => step(-1)}
        >
          <ChevronUp />
        </button>
        <button
          className="ps-next"
          title={t('下一项')}
          aria-label={t('下一项')}
          disabled={!current}
          onClick={() => step(1)}
        >
          <ChevronDown />
        </button>
        <button
          title={t('搜索结果')}
          aria-label={t('搜索结果')}
          aria-expanded={expanded}
          onClick={() => {
            expand(!expanded)
            input.current?.focus()
          }}
        >
          <List />
        </button>
        <button aria-label={t('关闭搜索')} onClick={close}>
          <X />
        </button>
      </div>
      <div className="ps-filters">
        <select aria-label={t('搜索范围')} value={path} onChange={(e) => scope(e.target.value)} title={path}>
          <option value={root.path}>{t('整个项目')}</option>
          {dir.path !== root.path && <option value={dir.path}>{t('当前目录')}</option>}
        </select>
        <select
          aria-label={t('匹配字段')}
          value={field}
          onChange={(e) => setField(e.target.value as typeof field)}
        >
          {fields.map((k) => (
            <option key={k} value={k}>
              {t(names.field[k])}
            </option>
          ))}
        </select>
        <select
          aria-label={t('文件类型')}
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {t(names.kind[k])}
            </option>
          ))}
        </select>
        <select
          aria-label={t('生成状态')}
          value={state}
          onChange={(e) => setState(e.target.value as typeof state)}
        >
          {states.map((k) => (
            <option key={k} value={k}>
              {t(names.state[k])}
            </option>
          ))}
        </select>
      </div>
      <div className="ps-body" ref={list}>
        {idle && (
          <div className="ps-suggestions">
            <small>{t('快速查找')}</small>
            <button
              onClick={() => {
                setField('prompt')
                input.current?.focus()
              }}
            >
              <Sprout />
              {t('按提示词找作品')}
            </button>
            <button
              onClick={() => {
                setField('reference')
                input.current?.focus()
              }}
            >
              <Image />
              {t('使用了哪些参考素材')}
            </button>
            <button
              onClick={() => {
                setState('running')
                input.current?.focus()
              }}
            >
              <LoaderCircle />
              {t('正在生成的任务')}
            </button>
          </div>
        )}
        <div id="ps-results" role="listbox" aria-label={t('搜索结果')}>
          {page.hits.map((hit, i) => {
            const { item, snippet } = hit
            const parent = item.path.slice(root.path.length + 1, -item.name.length - 1)
            return (
              <button
                id={'ps-' + i}
                role="option"
                aria-selected={active === i}
                key={item.path}
                title={item.path}
                onClick={() => open(i)}
                onFocus={() => select(i)}
              >
                <ResultIcon hit={hit} />
                <span className="ps-copy">
                  <b>
                    <Match text={item.name} query={term} />
                  </b>
                  {snippet && (
                    <span>
                      <Match text={snippet} query={term} />
                    </span>
                  )}
                  <small>{parent ? root.name + ' / ' + parent : root.name}</small>
                </span>
                <span className="ps-tag">
                  {[
                    hit.state && t(seedStatusLabel({ state: hit.state, phase: '' })),
                    snippet && t(names.field[hit.field]),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            )
          })}
        </div>
        {failed ? (
          <button className="ps-more" onClick={() => restart(retry + 1)}>
            {t('搜索未完成，点击重试')}
          </button>
        ) : !busy && page.cursor ? (
          <button className="ps-more" onClick={() => more.current?.()}>
            {t('加载更多')}
          </button>
        ) : (
          !idle && !busy && !current && <p>{t('没有匹配的文件')}</p>
        )}
      </div>
      <footer>
        <span role="status">
          {idle
            ? root.name
            : busy
              ? t('正在搜索') + ' · ' + page.scanned
              : t('搜索结果') + ' · ' + page.hits.length + (page.cursor ? '+' : '')}
        </span>
        {!!page.truncated && <span>{t('大文件仅查前 512 KB')}</span>}
        {!!page.unreadable && (
          <span>
            {t('未读取')} {page.unreadable}
          </span>
        )}
        <small>
          <ArrowUp />
          <ArrowDown />
          {t('选择')} <CornerDownLeft />
          {t('定位到画布')}
        </small>
      </footer>
    </div>
  )
}
